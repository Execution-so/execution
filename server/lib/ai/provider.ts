// The provider seam (Pivot Phase 1, T1). EVERY model client in the app is
// constructed here - nowhere else. Tests mock "@anthropic-ai/sdk" by module
// path; this module must keep importing it so those mocks keep intercepting.
import Anthropic from "@anthropic-ai/sdk";
import { AI_MODELS, usesAdaptiveSonnet } from "../ai-models";
import { SOVEREIGN_NEEDS_OPENAI_COMPAT } from "./policy";

export type ModelRole = "interface" | "engine";

/** The narrow slice of the Anthropic client the app actually uses. The
 *  OpenAI-compat adapter (T7) implements this same interface. */
export interface ModelClient {
  messages: {
    create(
      params: Anthropic.MessageCreateParamsNonStreaming,
      opts?: { signal?: AbortSignal },
    ): Promise<Anthropic.Message>;
  };
}

export interface ResolvedModel {
  client: ModelClient;
  modelId: string;
  /** "anthropic" clients wrap the SDK (streaming/thinking capable);
   *  "openai-compat" clients support messages.create only. Callers that need
   *  streaming (strategy generation) must branch on this. */
  provider: "anthropic" | "openai-compat";
}

// Sonnet 5.6 always uses adaptive thinking and only accepts auto or none.
// Keep the requested tool explicit in the prompt and validate its output at the caller.
export function sonnetRequest(p: Anthropic.MessageCreateParamsNonStreaming): Anthropic.MessageCreateParamsNonStreaming {
  if (!usesAdaptiveSonnet(p.model)) return p;
  const { thinking, temperature, top_k, top_p, tool_choice, ...rest } = p;
  if (tool_choice?.type !== "tool" && tool_choice?.type !== "any") return { ...rest, tool_choice };
  const instruction = "Respond by calling " + (tool_choice.type === "tool" ? tool_choice.name : "one of the provided tools") + ". Return the result through the tool only.";
  return {
    ...rest,
    system: typeof p.system === "string" ? p.system + "\n\n" + instruction
      : [...(p.system ?? []), { type: "text", text: instruction }],
    tool_choice: { type: "auto", disable_parallel_tool_use: true },
  };
}

function anthropicClient(apiKey: string) {
  const sdk = new Anthropic({ apiKey });
  return {
    messages: {
      create: (params: Anthropic.MessageCreateParamsNonStreaming, options?: { signal?: AbortSignal }) =>
        sdk.messages.create(sonnetRequest(params), options),
      stream: (...args: Parameters<typeof sdk.messages.stream>) => sdk.messages.stream(...args),
    },
  };
}

function envAnthropicKey(): string | undefined {
  return process.env.MY_ANTHROPIC_KEY || process.env.ANTHROPIC_API_KEY;
}

/** Can a model client be built for this workspace (or, with no id, for the
 *  deployment)? It asks getModelClient itself, so a BYOK workspace on a
 *  deployment with no key counts as configured and a workspace whose own key
 *  or policy is broken does not (F4 E2). No network call: building a client
 *  only reads the policy row and env.
 *
 *  `role` is the model the caller goes on to use. A policy can name one model
 *  and not the other, so a route that calls the engine asks about the engine:
 *  asked about the interface, it would pass this gate and fail at the call. */
export async function isAiConfigured(workspaceId?: string, role: ModelRole = "interface"): Promise<boolean> {
  try {
    await getModelClient(role, { workspaceId });
    return true;
  } catch {
    return false;
  }
}

// Model-id precedence: AI_*_MODEL (v0 provider-agnostic override) > CLAUDE_*_MODEL
// (via AI_MODELS, existing Anthropic-only override) > alias default.
function modelIdFor(role: ModelRole): string {
  if (role === "engine") return process.env.AI_ENGINE_MODEL || AI_MODELS.sonnet;
  return process.env.AI_INTERFACE_MODEL || AI_MODELS.haiku;
}

/**
 * Resolve the model client + id for a role. Async by design: `opts.workspaceId`
 * triggers a per-workspace policy lookup (a discrete pooled read - NEVER called
 * inside a transaction, IRON RULE PR #105).
 *
 * Resolution order (the pivot's load-bearing decision tree - keep this diagram
 * true; it is cited by the eng review and the plan):
 *
 *   getModelClient(role, { workspaceId? })
 *      |
 *      +- workspaceId? --> read policy + key (discrete pooled read; THROWS on
 *      |                   unreadable stored policy - fail closed, 8A)
 *      |     |
 *      |     +- policy.kind = openai-compat -> key? --> OpenAICompatClient
 *      |     |        |                         +- no -> THROW (2A: never platform)
 *      |     |        +- models[role]? -- no --> THROW named error (11A: never Claude ids)
 *      |     |
 *      |     +- deploymentMode byok/sovereign AND no usable key -> THROW (2A, landed in T6)
 *      |     |
 *      |     +- workspace key present ---------> Anthropic client w/ workspace key (BYOK)
 *      |
 *      +- env AI_PROVIDER_KIND = openai-compat -> OpenAICompatClient (self-host + harness)
 *      |
 *      +- platform Anthropic key (saas default)
 *
 * The workspace block comes FIRST on purpose: a workspace that declared
 * byok/sovereign always RETURNS or THROWS inside it, so it can never reach the
 * env branch and silently ride the deployment's own key (T7 review, item A).
 * Only a saas/anthropic workspace with no key of its own falls through.
 *
 * NO CACHING (T9, deliberate): this is one PK-indexed 2-column read immediately
 * before a model call that costs orders of magnitude more. Caching it would put
 * a staleness window between "admin revokes the key / repoints the provider" and
 * "requests stop going to the old destination" - a sovereignty leak with a
 * timer. Re-measure only if the read ever shows up in a profile.
 *
 * isAiConfigured() above resolves through this same function, so the gate a
 * route checks can never disagree with the client it then builds (F4 E2).
 */
export async function getModelClient(
  role: ModelRole,
  opts?: { workspaceId?: string },
): Promise<ResolvedModel> {
  // (1)+(2) Workspace policy. Dynamic import keeps provider.ts import-light, so
  // test files that mock "./policy-store" and ones that never touch it both work.
  if (opts?.workspaceId) {
    const { readWorkspaceModelConfig } = await import("./policy-store");
    const cfg = await readWorkspaceModelConfig(opts.workspaceId);
    const mode = cfg.policy?.deploymentMode ?? "saas";

    if (cfg.policy?.provider.kind === "openai-compat") {
      // Sovereign rule: a workspace that names its own provider NEVER silently
      // degrades to the env or platform provider - not on a missing key, not on
      // a missing model id. Both exits below are throws.
      const key = cfg.byokProviderKey;
      if (!key) {
        throw new Error(
          "workspace model policy names an openai-compat provider but no API key is stored - re-enter it in Settings, AI Usage",
        );
      }
      const modelId = cfg.policy.models[role];
      if (!modelId) {
        // 11A: borrowing a Claude alias id here would 404 every request against
        // a non-Anthropic server, with the least diagnosable symptom possible.
        throw new Error(
          `workspace model policy names no model for role "${role}" - set models.${role} in the policy`,
        );
      }
      // Twin of the anthropic+baseUrl guard below (T9 Critical 1). The write
      // schema rejects sovereign+openai-compat with no baseUrl, but the READ
      // schema is lenient by design: a policy written by a newer deploy that
      // restructures `provider` has its unknown keys stripped and baseUrl
      // defaults to null. Passing undefined to the OpenAI SDK resolves to
      // OPENAI_BASE_URL or api.openai.com, so a workspace whose whole
      // declaration is "my traffic never leaves my perimeter" would dial OpenAI
      // on its own credentials. Fail closed.
      if (mode === "sovereign" && !cfg.policy.provider.baseUrl) {
        throw new Error(
          'deploymentMode "sovereign" requires provider.baseUrl - re-save the policy in Settings, AI Usage',
        );
      }
      const { OpenAICompatClient } = await import("./openai-compat");
      return {
        client: new OpenAICompatClient({
          apiKey: key,
          baseUrl: cfg.policy.provider.baseUrl ?? undefined,
        }),
        modelId,
        provider: "openai-compat",
      };
    }

    // Anthropic kind. The write schema now rejects a baseUrl here (Critical 1),
    // but the READ schema is lenient by design, so a row stored before that rule
    // existed still parses. Dialing api.anthropic.com while the stored policy
    // names a private gateway is the leak the rule exists to stop, so fail
    // closed rather than silently ignoring the field.
    if (cfg.policy?.provider.baseUrl) {
      throw new Error(
        'workspace model policy sets provider.baseUrl with kind "anthropic", which is not routable - re-save the policy as kind "openai-compat" to use that endpoint',
      );
    }

    // F4 E3: same leniency. A sovereign row stored before the write rule on the
    // anthropic kind would dial api.anthropic.com on the workspace key. Fail closed.
    if (mode === "sovereign") {
      throw new Error(`${SOVEREIGN_NEEDS_OPENAI_COMPAT} - re-save the policy in Settings, AI Usage`);
    }

    // 2A (landed in T6, RETAINED - do not delete): a workspace that DECLARED
    // byok/sovereign never silently rides the platform or env key. An absent or
    // decrypt-failed key is a loud, admin-fixable error.
    if (mode !== "saas" && !cfg.byokProviderKey) {
      throw new Error(
        `workspace model key missing or invalid (deploymentMode=${mode}) - re-enter it in Settings, AI Usage`,
      );
    }
    if (cfg.byokProviderKey) {
      return {
        client: anthropicClient(cfg.byokProviderKey),
        modelId: cfg.policy?.models[role] ?? modelIdFor(role),
        provider: "anthropic",
      };
    }
    // Reachable ONLY as saas + anthropic + no workspace key: nothing sovereign
    // was declared, so fall through to the deployment's own provider. Policy
    // model ids deliberately do not carry into those branches - a request riding
    // the deployment's key rides the deployment's model ids too.
  }

  // (3) env-configured provider (self-hosted deployments + the qualification harness).
  const kind = (process.env.AI_PROVIDER_KIND ?? "anthropic") as "anthropic" | "openai-compat";
  if (kind === "openai-compat") {
    const apiKey = process.env.AI_API_KEY;
    if (!apiKey) throw new Error("AI not configured - AI_PROVIDER_KIND=openai-compat requires AI_API_KEY");
    const { OpenAICompatClient, parseReasoningSetting } = await import("./openai-compat");
    // Per-role reasoning knob (env branch ONLY - the workspace-policy branch above
    // has no reasoning field yet and stays byte-identical). Interface = off for
    // reasoning-by-default models, engine = operator's choice. Unset sends nothing.
    const reasoning = parseReasoningSetting(role === "engine" ? "AI_ENGINE_REASONING" : "AI_INTERFACE_REASONING");
    return {
      client: new OpenAICompatClient({ apiKey, baseUrl: process.env.AI_BASE_URL, reasoning }),
      modelId: modelIdFor(role),
      provider: "openai-compat",
    };
  }

  // (4) platform default.
  const apiKey = envAnthropicKey();
  if (!apiKey) throw new Error("AI not configured - set MY_ANTHROPIC_KEY (or ANTHROPIC_API_KEY)");
  return { client: anthropicClient(apiKey), modelId: modelIdFor(role), provider: "anthropic" };
}

