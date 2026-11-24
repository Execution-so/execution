import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { workspaces } from "@shared/schema";
import { requireAuth, requireWorkspace, requireAdmin } from "../middleware/auth";
import { modelPolicySchema, modelPolicySchemaStrict, SOVEREIGN_NEEDS_OPENAI_COMPAT, type ModelPolicy } from "../lib/ai/policy";
import { readWorkspaceModelConfig, writeWorkspaceModelKey } from "../lib/ai/policy-store";
import { createAuditLog } from "../storage";

const router = Router({ mergeParams: true });

/** One audit row per key/policy write. The payload records THAT a write
 *  happened and by whom - never any part of the secret material. */
function auditModelWrite(
  req: Request,
  action: "model_policy_updated" | "model_key_updated" | "model_key_cleared",
  metadata?: Record<string, unknown>,
): Promise<void> {
  return createAuditLog({
    workspaceId: String(req.params.workspaceId),
    userId: req.user?.id,
    action,
    entityType: "workspace",
    entityId: String(req.params.workspaceId),
    metadata,
  }).catch((err) => {
    console.error(`[model-policy] audit ${action} failed:`, err);
  });
}

// BYOK (Pivot T6): the key is write-only - GET exposes presence + last4 only.
router.get(
  "/:workspaceId/model-policy",
  requireAuth, requireWorkspace, requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const cfg = await readWorkspaceModelConfig(String(req.params.workspaceId));
      res.json({
        success: true,
        data: {
          policy: cfg.policy,
          hasByokKey: cfg.byokProviderKey != null,
          keyLast4: cfg.byokProviderKey ? cfg.byokProviderKey.slice(-4) : null,
        },
      });
    } catch (err) {
      // readWorkspaceModelConfig throws on an unreadable stored policy (fail
      // closed). Surface it as a 500 rather than pretending the mode is saas.
      console.error("[model-policy] GET failed:", err);
      res.status(500).json({ success: false, error: "Failed to load model policy" });
    }
  },
);

/** 5A key ping, adapter-aware since T9. The candidate key is transmitted to the
 *  destination the policy ITSELF names - never to a provider the admin did not
 *  choose - using the same construction getModelClient uses. Takes the policy
 *  rather than a workspace id so the caller's existing read is reused (one DB
 *  read per PUT, not two).
 *
 *  Note this deliberately does NOT go through getModelClient - that resolves
 *  the STORED key, and the whole point here is to validate a CANDIDATE key
 *  before it is stored. Errors are reduced to a status-derived reason so the
 *  key can never ride out in a provider error string. */
export async function pingProviderKey(
  policy: ModelPolicy | null,
  apiKey: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    if (policy?.provider.kind === "openai-compat") {
      // The write schema (11A) guarantees both model ids on this kind, but the
      // READ schema is lenient by design - so check rather than assert.
      const model = policy.models.interface;
      if (!model) return { ok: false, reason: "the policy names no models.interface to validate against" };
      // Same fail-closed guard as the factory (T9 Critical 1, openai-compat
      // twin). A null baseUrl resolves to the OpenAI SDK default, so a
      // leniently-parsed sovereign policy would ship the CANDIDATE key to
      // api.openai.com as a Bearer header. Refuse BEFORE any client is
      // constructed or any byte leaves the server.
      if (policy.deploymentMode === "sovereign" && !policy.provider.baseUrl) {
        return {
          ok: false,
          reason: 'deploymentMode "sovereign" requires provider.baseUrl - re-save the policy in Settings, AI Usage',
        };
      }
      const { OpenAICompatClient } = await import("../lib/ai/openai-compat");
      const client = new OpenAICompatClient({ apiKey, baseUrl: policy.provider.baseUrl ?? undefined });
      await client.messages.create({
        model,
        max_tokens: 1,
        messages: [{ role: "user", content: "ping" }],
      });
      return { ok: true };
    }
    // Same fail-closed guard as the factory (T9 Critical 1). This path
    // TRANSMITS the candidate key, so a stored policy naming a gateway we do not
    // dial must refuse rather than quietly ship the key to api.anthropic.com.
    if (policy?.provider.baseUrl) {
      return {
        ok: false,
        reason: 'the policy sets provider.baseUrl with kind "anthropic", which is not routable - re-save it as kind "openai-compat"',
      };
    }
    // F4 E3: sovereign on the anthropic kind would ship the candidate key to
    // api.anthropic.com. Refuse before any byte leaves the server.
    if (policy?.deploymentMode === "sovereign") {
      return { ok: false, reason: SOVEREIGN_NEEDS_OPENAI_COMPAT };
    }
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey });
    await client.messages.create({
      // The platform alias, not policy.models.interface: a bogus model id in the
      // policy must not block storing a perfectly good key.
      model: (await import("../lib/ai-models")).AI_MODELS.haiku,
      max_tokens: 1,
      messages: [{ role: "user", content: "ping" }],
    });
    return { ok: true };
  } catch (err) {
    const status = (err as { status?: number }).status;
    return {
      ok: false,
      reason:
        status === 401 || status === 403
          ? "invalid or unauthorized key"
          : `provider error (${status ?? "network"})`,
    };
  }
}

const keyBody = z.object({ apiKey: z.string().min(20).max(300) });
router.put(
  "/:workspaceId/model-key",
  requireAuth, requireWorkspace, requireAdmin,
  async (req: Request, res: Response) => {
    const parsed = keyBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: "apiKey must be a 20-300 char string" });
    }
    const workspaceId = String(req.params.workspaceId);

    // The ping TRANSMITS the candidate key, so it must go to the destination the
    // policy names and nowhere else. T6 refused outright when the policy named a
    // non-Anthropic provider (no adapter existed yet, and guessing the endpoint
    // would have shipped a sovereign customer's key to a third party). T9 pings
    // through that policy's own client instead, so a sovereign workspace can
    // finally hold a key. An UNREADABLE policy still refuses: an unknown
    // destination is exactly the case where we must not guess.
    let current;
    try {
      current = await readWorkspaceModelConfig(workspaceId);
    } catch (err) {
      console.error("[model-policy] key PUT could not read the current policy:", err);
      return res.status(500).json({ success: false, error: "Failed to read the workspace model policy" });
    }

    // 5A: validate BEFORE storing - a bad key should fail HERE, at the admin,
    // not an hour later inside someone else's chat. ~1 token, admin-initiated.
    const ping = await pingProviderKey(current.policy, parsed.data.apiKey);
    if (!ping.ok) {
      return res.status(400).json({ success: false, error: `Key rejected by the model provider: ${ping.reason}` });
    }
    try {
      await writeWorkspaceModelKey(workspaceId, parsed.data.apiKey);
    } catch {
      // Deliberately does NOT forward, log or echo the error: the app's global
      // handler logs raw errors and returns err.message, and a failed write's
      // drizzle error carries the ciphertext as a query param. Static only.
      console.error("[model-policy] key write failed for workspace", workspaceId);
      return res.status(500).json({ success: false, error: "Failed to store the key" });
    }
    await auditModelWrite(req, "model_key_updated");
    res.json({ success: true, data: { hasByokKey: true, keyLast4: parsed.data.apiKey.slice(-4) } });
  },
);

router.delete(
  "/:workspaceId/model-key",
  requireAuth, requireWorkspace, requireAdmin,
  async (req: Request, res: Response) => {
    try {
      await writeWorkspaceModelKey(String(req.params.workspaceId), null);
    } catch (err) {
      // Safe to log here: the clear path's only query param is NULL.
      console.error("[model-policy] key clear failed:", err);
      return res.status(500).json({ success: false, error: "Failed to remove the key" });
    }
    await auditModelWrite(req, "model_key_cleared");
    res.json({ success: true, data: { hasByokKey: false } });
  },
);

const policyBody = z.object({ policy: modelPolicySchemaStrict }); // 11A: write-side is STRICT
router.put(
  "/:workspaceId/model-policy",
  requireAuth, requireWorkspace, requireAdmin,
  async (req: Request, res: Response) => {
    const parsed = policyBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid model policy" });
    }
    const workspaceId = String(req.params.workspaceId);
    try {
      // 9A: the stored key was entered for a specific destination. If the
      // destination changes (provider kind OR baseUrl), WIPE it - this closes the
      // exfiltration path (repoint baseUrl -> receive the key as a Bearer header)
      // and the accidental cross-provider key send. The response says so.
      //
      // ONE RULE: an UNKNOWN current destination counts as a change. Two states
      // that are easy to conflate but are not the same:
      //  - policy ABSENT (the common state - the Settings panel stores a key
      //    without ever writing a policy) is KNOWN, not unknown: the factory
      //    treats a null policy as saas/anthropic, so that IS the destination in
      //    effect. Compare against it, which means a repoint to openai-compat
      //    still wipes. Missing this was the live exfiltration hole.
      //  - policy UNREADABLE is genuinely unknown - it could have named any
      //    endpoint - so never guess: always wipe. Tolerated here rather than
      //    fatal so this route stays the escape hatch policy-store's own error
      //    message promises; otherwise an unreadable policy 500s every route AND
      //    every AI call and only a direct DB write recovers the workspace.
      let currentDestination: ModelPolicy | null;
      try {
        currentDestination = (await readWorkspaceModelConfig(workspaceId)).policy ?? modelPolicySchema.parse({});
      } catch {
        currentDestination = null;
      }
      const destinationChanged =
        currentDestination == null ||
        currentDestination.provider.kind !== parsed.data.policy.provider.kind ||
        currentDestination.provider.baseUrl !== parsed.data.policy.provider.baseUrl;
      if (destinationChanged) {
        await writeWorkspaceModelKey(workspaceId, null);
      }
      await db.update(workspaces)
        .set({ modelPolicy: parsed.data.policy })
        .where(eq(workspaces.id, workspaceId));
      await auditModelWrite(req, "model_policy_updated", {
        deploymentMode: parsed.data.policy.deploymentMode,
        providerKind: parsed.data.policy.provider.kind,
        // The endpoint IS the destination - it is the field a "where did this
        // workspace's traffic go" forensic question actually needs, and unlike
        // the key it is not secret.
        baseUrl: parsed.data.policy.provider.baseUrl,
        keyCleared: destinationChanged,
      });
      res.json({
        success: true,
        data: {
          policy: parsed.data.policy,
          keyCleared: destinationChanged,
          ...(destinationChanged ? { notice: "Provider destination changed - re-enter the API key." } : {}),
        },
      });
    } catch (err) {
      console.error("[model-policy] PUT failed:", err);
      res.status(500).json({ success: false, error: "Failed to save model policy" });
    }
  },
);

export default router;
