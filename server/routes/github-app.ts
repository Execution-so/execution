/**
 * GitHub App user-facing routes (install flow, repo picker, mappings).
 *
 * Mounted at /api/workspaces/:workspaceId/github by routes.ts.
 * All routes require auth + workspace membership + githubIntegration feature.
 */

import crypto from "crypto";
import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  GITHUB_LOGIN_MAX,
  GITHUB_LOGIN_PATTERN,
  type GithubAppManifestStart,
  type GithubAppStatus,
} from "@shared/github-app";
import { requireAuth, requireWorkspace } from "../middleware/auth";
import { isWorkspaceIdLocked } from "../lib/billing/trial-manager";
import { requireFeature } from "../lib/billing/tier-guard";
import {
  buildInstallUrl,
  isGithubAppConfigured,
  listInstallationRepos,
  listRepoBranches,
} from "../lib/integrations/github-app/client";
import {
  appUrl,
  buildGithubAppManifest,
  canRegisterGithubApp,
  convertManifestCode,
  isInstallWorkspace,
  manifestFormAction,
  storeGithubApp,
} from "../lib/integrations/github-app/app-registration";
import { computeShippingPulse } from "../lib/integrations/github-app/shipping-pulse";
import { proposeMappingsForUnmappedCommits } from "../lib/integrations/github-app/ai-mapper";
import {
  upsertGithubInstallation,
  getGithubInstallationByWorkspace,
  getActiveMappingsForInitiative,
  listActiveMappingsForWorkspace,
  listProposedMappingsForWorkspace,
  createMapping,
  setMappingStatus,
  deleteMapping,
  createAuditLog,
  getWorkspaceMember,
} from "../storage";
import { createSignedState, verifySignedState } from "../lib/oauth-state";
import { rescanWorkspace } from "../lib/signals/ingest";
import pullRequestsRouter from "./github-pull-requests";
import { db } from "../db";
import { initiatives, workspaces } from "@shared/schema";
import { and, eq } from "drizzle-orm";

const router = Router({ mergeParams: true });

// Allowlist for the returnTo parameter used in the GitHub install flow.
// Only these destinations are trusted — anything else falls back to /integrations
// to prevent open-redirect attacks.
const ALLOWED_RETURN_TO = new Set(["/onboarding", "/onboarding/goals", "/integrations"]);

// The state of a manifest flow (registering the server's GitHub App), told
// apart from an install state by its kind. GitHub gives the admin an hour.
const MANIFEST_STATE = "github_app_manifest";
const MANIFEST_STATE_TTL_MS = 60 * 60 * 1000;
// An install state is as good for as long.
const INSTALL_STATE_TTL_MS = 60 * 60 * 1000;

const isAdminRole = (role: string | undefined) => role === "owner" || role === "admin";

router.use(requireAuth, requireWorkspace, requireFeature("githubIntegration"));
router.use("/pull-requests", pullRequestsRouter);

// ============================================================================
// Fixed-path callback router — mounted at /api/integrations/github (no workspace param)
// GitHub redirects here after the user installs the App. It uses the user's
// session, not the workspace param, so it lives outside the workspace-scoped router.
// ============================================================================
export const githubCallbackRouter = Router();
githubCallbackRouter.get("/callback", requireAuth, async (req: Request, res: Response) => {
  // Where the answer goes. Integrations until the signed state says where the
  // install was started, then that page, for a failure as much as a success.
  let returnTo = "/integrations";
  try {
    const installationIdRaw = req.query.installation_id;
    const setupAction = req.query.setup_action;
    const stateRaw = req.query.state;

    if (!installationIdRaw) {
      return res.redirect("/integrations?github=error&reason=missing_installation_id");
    }
    const installationId = String(installationIdRaw);

    // Verify the HMAC-signed state param to recover workspace ID.
    // Reject if missing, malformed, or signature doesn't match.
    if (typeof stateRaw !== "string") {
      return res.redirect("/integrations?github=error&reason=missing_state");
    }
    const decoded = verifySignedState(stateRaw);
    // Only the person who asked for the install, within the hour, and only
    // while still a member there: a state is not a pass anyone can carry.
    if (
      !decoded ||
      typeof decoded.workspaceId !== "string" ||
      decoded.userId !== req.user!.id ||
      typeof decoded.ts !== "number" ||
      Date.now() - decoded.ts > INSTALL_STATE_TTL_MS ||
      !(await getWorkspaceMember(decoded.workspaceId, req.user!.id))
    ) {
      return res.redirect("/integrations?github=error&reason=invalid_state");
    }
    const workspaceId = decoded.workspaceId;
    // A locked workspace connects nothing new (D7).
    if (await isWorkspaceIdLocked(workspaceId)) {
      return res.redirect("/integrations?github=error&reason=trial_ended");
    }
    // Re-validate returnTo from the decoded state against the allowlist.
    // Even though the state is HMAC-signed (tamper-proof), we defense-in-depth
    // here: only honor destinations we explicitly allow.
    if (typeof decoded.returnTo === "string" && ALLOWED_RETURN_TO.has(decoded.returnTo)) {
      returnTo = decoded.returnTo;
    }

    // Fetch the installation account info from GitHub so we know who installed it.
    // This is an App-level endpoint — requires JWT auth, not installation token auth.
    const { getAppOctokit } = await import("../lib/integrations/github-app/client");
    const octokit = await getAppOctokit();
    const { data: installation } = await octokit.request("GET /app/installations/{installation_id}", {
      installation_id: Number(installationId),
    });

    // installation.account is a union of User | Enterprise; only User has login/type.
    // Enterprise installations are rare; cast and fall back gracefully.
    const account = installation.account as { login?: string; type?: string } | null;
    const bound = await upsertGithubInstallation({
      workspaceId,
      installationId,
      accountLogin: account?.login || "unknown",
      accountType: account?.type || "User",
      installedByUserId: req.user!.id,
    });
    // C7: the installation is already linked to a different workspace. The
    // helper refused the re-bind; say so without naming the other workspace.
    if (!bound) {
      return res.redirect(`${returnTo}?github=error&reason=installation_already_linked`);
    }
    // Read the new installation now, not at the next 01:00 run. Fire and forget.
    rescanWorkspace(workspaceId);

    res.redirect(`${returnTo}?github=installed&action=${setupAction || "install"}`);
  } catch (err: any) {
    console.error("[github-app] callback error:", err?.message || err);
    console.error("[github-app] callback stack:", err?.stack);
    const detail = encodeURIComponent(String(err?.message || "unknown").slice(0, 100));
    res.redirect(`${returnTo}?github=error&reason=callback_failed&detail=${detail}`);
  }
});

// ============================================================================
// GET /manifest/callback: GitHub sends the browser here once the admin has
// created the app (self-hosted only), with a one-time code that buys the app's
// credentials. Then straight on to the install, the second half of connecting.
// ============================================================================
githubCallbackRouter.get("/manifest/callback", requireAuth, async (req: Request, res: Response) => {
  let returnTo = "/integrations";
  try {
    const decoded = typeof req.query.state === "string" ? verifySignedState(req.query.state) : null;
    // The state is tied to the browser that asked for it, and is good once.
    const session = req.session as any;
    const nonce: unknown = session?.githubAppManifestNonce;
    if (session) delete session.githubAppManifestNonce;
    if (
      !decoded ||
      decoded.kind !== MANIFEST_STATE ||
      decoded.userId !== req.user!.id ||
      typeof decoded.workspaceId !== "string" ||
      typeof decoded.ts !== "number" ||
      Date.now() - decoded.ts > MANIFEST_STATE_TTL_MS ||
      !nonce ||
      decoded.nonce !== nonce
    ) {
      // One reason for every way this can fail: the page's line is the same,
      // as GitHub may hold a new app that this server has no key for.
      return res.redirect("/integrations?github=error&reason=app_registration_failed");
    }
    if (typeof decoded.returnTo === "string" && ALLOWED_RETURN_TO.has(decoded.returnTo)) {
      returnTo = decoded.returnTo;
    }
    const workspaceId = decoded.workspaceId;

    // Asked again, not trusted from the state: in an hour a role can change,
    // and so can the server (someone else may have registered an app).
    const code = req.query.code;
    const member = await getWorkspaceMember(workspaceId, req.user!.id);
    if (
      typeof code !== "string" ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(code) ||
      !isAdminRole(member?.role) ||
      !canRegisterGithubApp() ||
      !(await isInstallWorkspace(workspaceId))
    ) {
      return res.redirect(`${returnTo}?github=error&reason=app_registration_failed`);
    }

    const app = await convertManifestCode(code);
    storeGithubApp(app);
    // The app is registered whether or not this row lands.
    createAuditLog({
      workspaceId,
      userId: req.user!.id,
      action: "github_app_registered",
      entityType: "integration",
      metadata: { appId: app.GITHUB_APP_ID, slug: app.GITHUB_APP_SLUG },
    }).catch((err) => console.error("[github-app] audit row for the registered app failed:", err?.message || err));

    const state = createSignedState({ workspaceId, userId: req.user!.id, returnTo, ts: Date.now() });
    res.redirect(buildInstallUrl(state));
  } catch (err: any) {
    console.error("[github-app] manifest callback error:", err?.message || err);
    res.redirect(`${returnTo}?github=error&reason=app_registration_failed`);
  }
});

// ============================================================================
// GET /install-url — build the GitHub install URL with state param
// ============================================================================
router.get("/install-url", async (req: Request, res: Response) => {
  if (!isGithubAppConfigured()) {
    return res.status(503).json({
      success: false,
      error: "GitHub App is not configured on this server",
    });
  }
  // Accept an optional returnTo query param and allowlist it before embedding
  // in the signed state. Off-allowlist values fall back to /integrations so
  // the callback never redirects to an attacker-controlled destination.
  const returnToRaw = typeof req.query.returnTo === "string" ? req.query.returnTo : undefined;
  const returnTo = returnToRaw && ALLOWED_RETURN_TO.has(returnToRaw) ? returnToRaw : "/integrations";
  // The state param round-trips back to /callback so we can resolve the workspace.
  // HMAC-signed so the callback can verify it hasn't been tampered with.
  const state = createSignedState({
    workspaceId: req.workspaceId!,
    userId: req.user!.id,
    returnTo,
    ts: Date.now(),
  });
  const url = buildInstallUrl(state);
  res.json({ success: true, data: { url } });
});

/**
 * Who may register this server's GitHub App from here: an owner or admin of
 * the workspace that owns the install, on a server that can take one.
 */
async function mayRegisterApp(req: Request): Promise<boolean> {
  return canRegisterGithubApp() && isAdminRole(req.workspaceRole) && (await isInstallWorkspace(req.workspaceId!));
}

// ============================================================================
// GET /app: does this server have a GitHub App, and may the caller register one
// ============================================================================
router.get("/app", async (req: Request, res: Response) => {
  try {
    const data: GithubAppStatus = {
      configured: isGithubAppConfigured(),
      canRegister: await mayRegisterApp(req),
      appUrl: appUrl(),
    };
    res.json({ success: true, data });
  } catch (err) {
    console.error("[github-app] app status failed:", err);
    res.status(500).json({ success: false, error: "Failed to read the GitHub App status" });
  }
});

const manifestSchema = z.object({
  // Left out: the app goes under the admin's own GitHub account.
  organization: z.string().trim().max(GITHUB_LOGIN_MAX).regex(GITHUB_LOGIN_PATTERN).optional(),
  returnTo: z.string().max(100).optional(),
});

// ============================================================================
// POST /app/manifest: the form the browser posts to GitHub to create the app
// ============================================================================
router.post("/app/manifest", async (req: Request, res: Response) => {
  const body = manifestSchema.safeParse(req.body ?? {});
  if (!body.success) {
    return res.status(400).json({ success: false, error: "That is not a GitHub organization name" });
  }
  try {
    if (!(await mayRegisterApp(req))) {
      return res.status(403).json({ success: false, error: "The GitHub App cannot be created from here" });
    }
    // GitHub sends the browser back with its session cookie and no token. A
    // browser with no session for this person would make the app on GitHub and
    // then have its code refused here, leaving an app nobody holds the key to.
    const session = req.session as any;
    if (session?.userId !== req.user!.id) {
      return res
        .status(409)
        .json({ success: false, error: "Sign in again, then create the GitHub App", code: "session_required" });
    }
    const returnTo =
      body.data.returnTo && ALLOWED_RETURN_TO.has(body.data.returnTo) ? body.data.returnTo : "/integrations";
    const nonce = crypto.randomBytes(16).toString("hex");
    session.githubAppManifestNonce = nonce;
    const state = createSignedState({
      kind: MANIFEST_STATE,
      workspaceId: req.workspaceId!,
      userId: req.user!.id,
      returnTo,
      nonce,
      ts: Date.now(),
    });
    const [workspace] = await db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, req.workspaceId!))
      .limit(1);
    const data: GithubAppManifestStart = {
      action: manifestFormAction(state, body.data.organization),
      manifest: JSON.stringify(buildGithubAppManifest(workspace?.name ?? "")),
    };
    res.json({ success: true, data });
  } catch (err: any) {
    console.error("[github-app] manifest start failed:", err?.message || err);
    res.status(500).json({ success: false, error: "The GitHub App form could not be made" });
  }
});

// ============================================================================
// GET /installation — current workspace installation summary
// ============================================================================
router.get("/installation", async (req: Request, res: Response) => {
  try {
    const installation = await getGithubInstallationByWorkspace(req.workspaceId!);
    res.json({ success: true, data: installation ?? null });
  } catch (err) {
    console.error("Error fetching installation:", err);
    res.status(500).json({ success: false, error: "Failed to fetch installation" });
  }
});

// ============================================================================
// GET /repos — list repos accessible to the workspace's installation
// ============================================================================
router.get("/repos", async (req: Request, res: Response) => {
  try {
    const installation = await getGithubInstallationByWorkspace(req.workspaceId!);
    if (!installation) {
      return res.json({ success: true, data: [] });
    }
    const repos = await listInstallationRepos(installation.installationId);
    res.json({ success: true, data: repos });
  } catch (err) {
    console.error("Error listing repos:", err);
    res.status(500).json({ success: false, error: "Failed to list repos" });
  }
});

// ============================================================================
// GET /repos/:repoOwner/:repoName/branches — list branches for a repo
// ============================================================================
router.get("/repos/:repoOwner/:repoName/branches", async (req: Request, res: Response) => {
  try {
    const installation = await getGithubInstallationByWorkspace(req.workspaceId!);
    if (!installation) return res.json({ success: true, data: [] });
    const branches = await listRepoBranches(
      installation.installationId,
      `${req.params.repoOwner}/${req.params.repoName}`
    );
    res.json({ success: true, data: branches });
  } catch (err) {
    console.error("Error listing branches:", err);
    res.status(500).json({ success: false, error: "Failed to list branches" });
  }
});

// ============================================================================
// GET /mappings — workspace's active + proposed mappings
// ============================================================================
router.get("/mappings", async (req: Request, res: Response) => {
  try {
    const [active, proposed] = await Promise.all([
      listActiveMappingsForWorkspace(req.workspaceId!),
      listProposedMappingsForWorkspace(req.workspaceId!),
    ]);
    res.json({ success: true, data: { active, proposed } });
  } catch (err) {
    console.error("Error listing mappings:", err);
    res.status(500).json({ success: false, error: "Failed to list mappings" });
  }
});

// ============================================================================
// GET /mappings/initiative/:initiativeId — active mappings for one initiative
// ============================================================================
router.get("/mappings/initiative/:initiativeId", async (req: Request, res: Response) => {
  try {
    // Workspace isolation: ensure the initiative belongs to this workspace
    const [init] = await db
      .select({ id: initiatives.id })
      .from(initiatives)
      .where(
        and(
          eq(initiatives.id, req.params.initiativeId as string),
          eq(initiatives.workspaceId, req.workspaceId!)
        )
      )
      .limit(1);
    if (!init) return res.status(404).json({ success: false, error: "Initiative not found" });

    const mappings = await getActiveMappingsForInitiative(req.params.initiativeId as string);
    res.json({ success: true, data: mappings });
  } catch (err) {
    console.error("Error fetching initiative mappings:", err);
    res.status(500).json({ success: false, error: "Failed to fetch mappings" });
  }
});

// ============================================================================
// POST /mappings — create a manual mapping
// ============================================================================
router.post("/mappings", async (req: Request, res: Response) => {
  try {
    const { initiativeId, repoFullName, branchPattern } = req.body ?? {};
    if (!initiativeId || !repoFullName) {
      return res.status(400).json({ success: false, error: "initiativeId and repoFullName are required" });
    }

    // Workspace isolation
    const [init] = await db
      .select({ id: initiatives.id })
      .from(initiatives)
      .where(
        and(
          eq(initiatives.id, initiativeId),
          eq(initiatives.workspaceId, req.workspaceId!)
        )
      )
      .limit(1);
    if (!init) return res.status(404).json({ success: false, error: "Initiative not found" });

    const installation = await getGithubInstallationByWorkspace(req.workspaceId!);
    if (!installation) {
      return res.status(400).json({ success: false, error: "GitHub App not installed for this workspace" });
    }

    // Reject a repoFullName the installation cannot actually access. Mirrors the
    // boundary the read tools already enforce at query time (see
    // get-initiative-github-activity-handler.ts, search-github-prs-handler.ts) so a
    // poisoned row can no longer be written in the first place. Case-insensitive:
    // GitHub repo owner/name matching is case-insensitive.
    const accessibleRepos = await listInstallationRepos(installation.installationId);
    const isAccessible = accessibleRepos.some(
      (r) => r.full_name.toLowerCase() === String(repoFullName).toLowerCase()
    );
    if (!isAccessible) {
      return res.status(400).json({
        success: false,
        error: `Repository "${repoFullName}" is not accessible to this workspace's GitHub App installation`,
      });
    }

    const mapping = await createMapping({
      initiativeId,
      workspaceId: req.workspaceId!,
      installationId: installation.installationId,
      repoFullName,
      branchPattern: branchPattern || null,
      mappingSource: "manual",
      status: "active",
      acceptedByUserId: req.user!.id,
    });
    res.json({ success: true, data: mapping });
  } catch (err) {
    console.error("Error creating mapping:", err);
    res.status(500).json({ success: false, error: "Failed to create mapping" });
  }
});

// ============================================================================
// POST /mappings/:id/accept — promote a proposed AI mapping to active
// ============================================================================
router.post("/mappings/:id/accept", async (req: Request, res: Response) => {
  try {
    const mapping = await setMappingStatus(
      req.params.id as string,
      req.workspaceId!,
      "active",
      req.user!.id
    );
    if (!mapping) return res.status(404).json({ success: false, error: "Mapping not found" });
    res.json({ success: true, data: mapping });
  } catch (err) {
    console.error("Error accepting mapping:", err);
    res.status(500).json({ success: false, error: "Failed to accept mapping" });
  }
});

// ============================================================================
// POST /mappings/:id/reject — mark a proposed mapping as rejected
// ============================================================================
router.post("/mappings/:id/reject", async (req: Request, res: Response) => {
  try {
    const mapping = await setMappingStatus(
      req.params.id as string,
      req.workspaceId!,
      "rejected",
      req.user!.id
    );
    if (!mapping) return res.status(404).json({ success: false, error: "Mapping not found" });
    res.json({ success: true, data: mapping });
  } catch (err) {
    console.error("Error rejecting mapping:", err);
    res.status(500).json({ success: false, error: "Failed to reject mapping" });
  }
});

// ============================================================================
// GET /shipping-pulse/:initiativeId — 4-state pulse indicator
// ============================================================================
router.get("/shipping-pulse/:initiativeId", async (req: Request, res: Response) => {
  try {
    // Workspace isolation
    const [init] = await db
      .select({ id: initiatives.id })
      .from(initiatives)
      .where(
        and(
          eq(initiatives.id, req.params.initiativeId as string),
          eq(initiatives.workspaceId, req.workspaceId!)
        )
      )
      .limit(1);
    if (!init) return res.status(404).json({ success: false, error: "Initiative not found" });

    const pulse = await computeShippingPulse(req.params.initiativeId as string);
    res.json({ success: true, data: pulse });
  } catch (err) {
    console.error("Error computing shipping pulse:", err);
    res.status(500).json({ success: false, error: "Failed to compute shipping pulse" });
  }
});

// ============================================================================
// POST /ai-suggestions/recompute — trigger AI mapping pass for unmapped commits
// Pro+ only.
// ============================================================================
router.post("/ai-suggestions/recompute", requireFeature("aiCommitMapping"), async (req: Request, res: Response) => {
  try {
    const result = await proposeMappingsForUnmappedCommits(req.workspaceId!);
    res.json({ success: true, data: result });
  } catch (err) {
    console.error("Error recomputing AI suggestions:", err);
    res.status(500).json({ success: false, error: "Failed to recompute AI suggestions" });
  }
});

// ============================================================================
// DELETE /mappings/:id — delete a mapping
// ============================================================================
router.delete("/mappings/:id", async (req: Request, res: Response) => {
  try {
    await deleteMapping(req.params.id as string, req.workspaceId!);
    res.json({ success: true });
  } catch (err) {
    console.error("Error deleting mapping:", err);
    res.status(500).json({ success: false, error: "Failed to delete mapping" });
  }
});

export default router;
