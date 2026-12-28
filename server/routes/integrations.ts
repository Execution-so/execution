import { Router, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { requireAuth, requireWorkspace, requireAdmin } from "../middleware/auth";
import { requireConnector, getWorkspaceTier } from "../lib/billing/tier-guard";
import { connectorLockedBy } from "../lib/billing/tier-config";
import { createSignedState, verifySignedState } from "../lib/oauth-state";
import { rescanWorkspace } from "../lib/signals/ingest";
import {
  createIntegration,
  getWorkspaceIntegrations,
  getIntegrationByType,
  getWorkspaceMember,
  createAuditLog,
} from "../storage";
import { updateIntegrationInWorkspace, deleteIntegrationInWorkspace } from "../storage-scoped";
import { composioRoutes, disconnectComposioApp, nativeTools, probeComposioApp } from "../edition-apps";
import {
  getOAuthUrl,
  exchangeCodeForTokens,
  encryptCredentials,
  decryptCredentials,
} from "../lib/integrations/oauth-helpers";
import { db } from "../db";
import { integrations, workspaceIntegrationKnowledge } from "@shared/schema";
import { paceKnowledgeScopeFilter } from "../lib/pace/knowledge/scope-filter";
import { getIntegrationCatalogForWorkspace, getIntegrationCatalogCount } from "../lib/integrations/catalog/catalog-store";
import type { CatalogListResponse } from "@shared/integration-catalog";
import { clientIp } from "../middleware/rate-limit";
import { isWorkspaceIdLocked, TRIAL_ENDED_MESSAGE } from "../lib/billing/trial-manager";

/**
 * After OAuth, fetch metadata (teams, projects, channels) from the provider
 * so Pace can resolve names to IDs without asking the user.
 */
export async function fetchIntegrationMetadata(
  type: string,
  tokens: Record<string, any>
): Promise<Record<string, any>> {
  const accessToken = tokens.access_token;
  if (!accessToken) return {};

  try {
    if (type === "linear") {
      const res = await fetch("https://api.linear.app/graphql", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: `{ teams { nodes { id name key } } organization { id name } }` }),
      });
      if (!res.ok) return {};
      const data = await res.json();
      return {
        organization: data.data?.organization || null,
        teams: data.data?.teams?.nodes || [],
      };
    }

    if (type === "jira") {
      // Fetch accessible resources (cloud instances) then projects
      const cloudRes = await fetch("https://api.atlassian.com/oauth/token/accessible-resources", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!cloudRes.ok) return {};
      const clouds = await cloudRes.json();
      const cloudId = clouds[0]?.id;
      if (!cloudId) return { cloudId: null, projects: [] };

      const projRes = await fetch(`https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/project/search?maxResults=50`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const projData = projRes.ok ? await projRes.json() : { values: [] };
      return {
        cloudId,
        cloudName: clouds[0]?.name || null,
        projects: (projData.values || []).map((p: any) => ({ id: p.id, key: p.key, name: p.name })),
      };
    }

    if (type === "clickup") {
      const res = await fetch("https://api.clickup.com/api/v2/team", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return {};
      const data = await res.json();
      const teams = (data.teams || []).map((t: any) => ({
        id: t.id,
        name: t.name,
        spaces: (t.spaces || []).map((s: any) => ({ id: s.id, name: s.name })),
      }));
      return { teams };
    }

    if (type === "slack") {
      // Fetch channels list for context
      const res = await fetch("https://slack.com/api/conversations.list?types=public_channel&limit=100&exclude_archived=true", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return {};
      const data = await res.json();
      // Slack returns HTTP 200 for auth/scope/rate-limit errors with {ok:false, error:"..."} in the body.
      // Trusting only res.ok silently persists channels:[] and leaves Pace asking the user for channel IDs.
      if (!data.ok) {
        console.error(`[Integrations] Slack conversations.list returned ok=false: ${data.error || "unknown"}`);
        return {};
      }
      const channels = (data.channels || []).map((c: any) => ({ id: c.id, name: c.name }));
      return { channels };
    }
  } catch (err) {
    console.error(`Failed to fetch ${type} metadata:`, err);
  }

  return {};
}

const router = Router({ mergeParams: true });

// All routes require auth + workspace membership
router.use(requireAuth, requireWorkspace);

/**
 * Fixed-path OAuth callback router — mounted at /api/integrations/callback/:type
 * OAuth providers require a static callback URL (no dynamic workspaceId in path).
 * The workspaceId is recovered from the base64url-encoded state parameter.
 */
export const oauthCallbackRouter = Router();

// Long enough to read a consent screen. A state kept past it, by someone who
// has since left or lost admin, connects nothing.
const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

oauthCallbackRouter.get("/:type", async (req: Request, res: Response) => {
  try {
    const type = String(req.params.type);
    const code = String(req.query.code || "");
    const state = req.query.state ? String(req.query.state) : null;

    if (!code) {
      return res.status(400).send("Missing authorization code");
    }
    if (!state) {
      return res.status(400).send("Missing state parameter");
    }

    // Verify the HMAC-signed state to extract workspaceId
    const decoded = verifySignedState(state);
    if (
      !decoded ||
      !decoded.workspaceId ||
      decoded.type !== type ||
      typeof decoded.ts !== "number" ||
      Date.now() - decoded.ts > OAUTH_STATE_TTL_MS
    ) {
      return res.status(400).send("Invalid or tampered state parameter");
    }
    const workspaceId = decoded.workspaceId as string;
    // No sign in reaches this route, so ask again whether whoever started the
    // connect is still an owner or admin there (the connect route's rule).
    const starter = typeof decoded.userId === "string" ? await getWorkspaceMember(workspaceId, decoded.userId) : undefined;
    if (starter?.role !== "owner" && starter?.role !== "admin") {
      return res.status(400).send("Invalid or tampered state parameter");
    }
    // A connect started before the trial ended saves nothing after it (D7, as the GitHub callback).
    if (await isWorkspaceIdLocked(workspaceId)) return res.status(402).send(TRIAL_ENDED_MESSAGE);

    const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
    const redirectUri = `${appUrl}/api/integrations/callback/${type}`;

    const tokens = await exchangeCodeForTokens(type, code, redirectUri);
    if (!tokens) {
      return res.status(502).send("Failed to exchange authorization code");
    }

    const encryptedCreds = encryptCredentials(tokens);

    // Fetch integration metadata (teams, projects, etc.) for Pace context
    const metadata = await fetchIntegrationMetadata(type, tokens);
    // Without a site, every subsequent project and issue read would be
    // empty. Do not mark the connection active or overwrite a working one.
    if (type === "jira" && !metadata.cloudId) {
      return res.status(502).send("Jira did not return an accessible site. Check your site permissions and reconnect.");
    }

    // For Slack, extract team ID from token response so we can look up workspace from events
    const configuration = type === "slack" && tokens.team?.id
      ? { ...metadata, teamId: tokens.team.id, teamName: tokens.team.name }
      : metadata;

    // Upsert integration
    const existing = await getIntegrationByType(workspaceId, type);
    let integrationId: string | undefined;
    const isReconnect = !!existing;
    if (existing) {
      // A native reconnect over a Composio row must make the row native, else it keeps
      // substrate=composio plus a dead Composio account id and every Composio-gated read
      // fails while the card says Connected (Acme Linear, 2026-09-16).
      const wasComposio = (existing as { substrate?: string }).substrate === "composio";
      await updateIntegrationInWorkspace(existing.id, workspaceId, {
        credentials: encryptedCreds,
        configuration,
        status: "active",
        lastSyncedAt: new Date(),
        ...(wasComposio ? { substrate: "native" as const, composioConnectedAccountId: null } : {}),
      });
      integrationId = existing.id;
    } else {
      const created = await createIntegration({
        workspaceId,
        integrationType: type as any,
        integrationName: type.charAt(0).toUpperCase() + type.slice(1),
        credentials: encryptedCreds,
        configuration,
        lastSyncedAt: new Date(),
      });
      integrationId = created?.id;
    }

    // Best-effort audit trail. userId comes from the signed state since the
    // callback router runs outside requireAuth (OAuth providers don't carry
    // session cookies on the redirect back).
    if (integrationId) {
      try {
        await createAuditLog({
          workspaceId,
          userId: typeof decoded.userId === "string" ? decoded.userId : undefined,
          action: "integration_connected",
          entityType: "integration",
          entityId: integrationId,
          metadata: {
            integrationType: type,
            integrationName: type.charAt(0).toUpperCase() + type.slice(1),
            reconnect: isReconnect,
          },
          ipAddress: clientIp(req),
        });
      } catch (auditErr) {
        console.error("[Integrations] Failed to write audit log on connect:", auditErr);
      }
      // Read the new tool now, not at the next 01:00 run. Fire and forget.
      rescanWorkspace(workspaceId);
    }

    // Send a success page that notifies the opener and closes the popup
    const label = type.charAt(0).toUpperCase() + type.slice(1);
    res.send(`<!DOCTYPE html>
<html><head><title>Connected</title>
<style>
  body { background: #0a0a12; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
  .card { text-align: center; padding: 2rem; }
  .check { font-size: 3rem; margin-bottom: 1rem; }
  h2 { margin: 0 0 0.5rem; font-size: 1.25rem; }
  p { color: #94a3b8; font-size: 0.875rem; margin: 0; }
</style>
</head><body>
<div class="card">
  <div class="check">\u2705</div>
  <h2>${label} connected successfully</h2>
  <p>This window will close automatically\u2026</p>
</div>
<script>
  // Notify the parent window to refresh integrations list
  if (window.opener) {
    window.opener.postMessage({ type: 'integration-connected', integration: '${type}' }, '*');
  }
  setTimeout(function() { window.close(); }, 2000);
</script>
</body></html>`);
  } catch (err: any) {
    console.error("OAuth callback failed:", err);
    res.status(500).send("OAuth callback failed");
  }
});

/**
 * GET / — List workspace integrations
 */
router.get("/", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const integrationList = await getWorkspaceIntegrations(workspaceId);

    // Strip credentials from response
    const sanitized = integrationList.map((i) => ({
      ...i,
      credentials: undefined,
      hasCredentials: !!i.credentials,
    }));

    // Connection state is mutable and security-relevant; never serve cached/304s for it,
    // otherwise a disconnect can be masked by an upstream cache or browser validator.
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: sanitized });
  } catch (err: any) {
    console.error("Failed to list integrations:", err);
    res.status(500).json({ success: false, error: "Failed to list integrations" });
  }
});

// Composio connect, PostHog project and rederive routes (paid). Mounted here,
// before the /:type and /:id patterns below, so they never capture these paths.
if (composioRoutes) router.use(composioRoutes);

/**
 * GET /catalog — the integration catalog (native + composio) with a per-workspace
 * `connected` flag. Powers the Browse tab (Phase 3D). Read-only. Does NOT return
 * `substrate` — positioning rule §12 keeps substrate System-Admin-only; the tab
 * decides Connect vs Request-access from `status` alone. Supports
 * status/category/search/limit/offset query params.
 */
router.get("/catalog", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const limitRaw = Number(req.query.limit);
    const offsetRaw = Number(req.query.offset);
    const status = typeof req.query.status === "string" ? (req.query.status as any) : undefined;
    const category = typeof req.query.category === "string" ? (req.query.category as any) : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const connectedOnly = req.query.connectedOnly === "true";
    const connectable = req.query.connectable === "true";
    const keysRaw = typeof req.query.keys === "string" ? req.query.keys : undefined;
    const keys = keysRaw ? keysRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const [catalog, total] = await Promise.all([
      getIntegrationCatalogForWorkspace(workspaceId, {
        status,
        category,
        search,
        keys,
        connectedOnly,
        connectable,
        limit: Number.isFinite(limitRaw) ? limitRaw : undefined,
        offset: Number.isFinite(offsetRaw) ? offsetRaw : undefined,
      }),
      getIntegrationCatalogCount(workspaceId, { status, category, search, keys }),
    ]);
    // lockedBy: the feature the workspace's tier lacks for this tool, so the
    // client prompts for the upgrade before it asks for a connect we refuse.
    const tier = await getWorkspaceTier(workspaceId);
    const entries = catalog.map((entry) => {
      const lockedBy = connectorLockedBy(tier, entry.catalogKey);
      return lockedBy ? { ...entry, lockedBy } : entry;
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: { entries, total } satisfies CatalogListResponse });
  } catch (err: any) {
    console.error("Failed to list integration catalog:", err);
    res.status(500).json({ success: false, error: "Failed to list integration catalog" });
  }
});


/**
 * GET /linear/projects — Fetch Linear projects for linking UI
 */
router.get("/linear/projects", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const { fetchLinearProjects } = await import("../lib/integrations/linear-sync");
    const projects = await fetchLinearProjects(req.workspaceId!);
    res.json({ success: true, data: projects });
  } catch (err: any) {
    console.error("Failed to fetch Linear projects:", err);
    res.status(500).json({ success: false, error: "Failed to fetch Linear projects" });
  }
});

/**
 * GET /jira/projects — Fetch Jira projects for linking UI
 */
router.get("/jira/projects", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const { fetchJiraProjects } = await import("../lib/integrations/jira-sync");
    const projects = await fetchJiraProjects(req.workspaceId!);
    res.json({ success: true, data: projects });
  } catch (err: any) {
    console.error("Failed to fetch Jira projects:", err);
    res.status(500).json({ success: false, error: "Failed to fetch Jira projects" });
  }
});

/**
 * POST /:type/connect — Initiate OAuth flow (returns redirect URL)
 * Admin-only
 */
router.post("/:type/connect", requireAdmin, requireConnector(), async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const type = String(req.params.type);

    // A tool this edition does not connect is as invalid as an unknown one.
    const validTypes = ["jira", "linear", "clickup", "slack"].filter((t) => !nativeTools || t in nativeTools);
    if (!validTypes.includes(type)) {
      return res.status(400).json({ success: false, error: "Invalid integration type" });
    }

    // Check if already connected
    const existing = await getIntegrationByType(workspaceId, type);
    if (existing && existing.status === "active") {
      return res.status(409).json({ success: false, error: "Integration already connected" });
    }

    // HMAC-signed state for CSRF protection — callback verifies the signature.
    // userId is embedded so the callback can attribute the audit log entry without
    // a session (the callback router is mounted outside requireAuth).
    const encodedState = createSignedState({
      workspaceId,
      type,
      userId: req.user?.id,
      ts: Date.now(),
    });

    const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
    const redirectUri = `${appUrl}/api/integrations/callback/${type}`;

    const authUrl = getOAuthUrl(type, encodedState, redirectUri, nativeTools?.[type]?.scopes);
    if (!authUrl) {
      return res.status(501).json({
        success: false,
        // A self-hosted admin reads this in a toast on the first Connect.
        error: `${type.charAt(0).toUpperCase() + type.slice(1)} is not set up on this server. Set ${type.toUpperCase()}_CLIENT_ID and ${type.toUpperCase()}_CLIENT_SECRET.`,
      });
    }

    res.json({ success: true, data: { authUrl, state: encodedState } });
  } catch (err: any) {
    console.error("Failed to initiate OAuth:", err);
    res.status(500).json({ success: false, error: "Failed to initiate OAuth" });
  }
});

/**
 * GET /callback/:type — Legacy callback path (redirects to fixed-path handler)
 * Kept for backwards compatibility. New OAuth apps should use /api/integrations/callback/:type
 */
router.get("/callback/:type", async (req: Request, res: Response) => {
  const type = String(req.params.type);
  const query = new URLSearchParams(req.query as Record<string, string>).toString();
  const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
  res.redirect(`${appUrl}/api/integrations/callback/${type}?${query}`);
});

/**
 * PATCH /:id/config — Update integration configuration
 * Admin-only. Used to set Slack bot settings, channel preferences, etc.
 */
router.patch("/:id/config", requireAdmin, async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const integrationList = await getWorkspaceIntegrations(workspaceId);
    const integration = integrationList.find((i) => i.id === String(req.params.id));
    if (!integration) {
      return res.status(404).json({ success: false, error: "Integration not found" });
    }

    const newConfig = req.body.configuration;
    if (!newConfig || typeof newConfig !== "object") {
      return res.status(400).json({ success: false, error: "Invalid configuration" });
    }

    // Merge with existing configuration
    const existingConfig = (integration.configuration as Record<string, unknown>) || {};
    const mergedConfig = { ...existingConfig, ...newConfig };

    const updated = await updateIntegrationInWorkspace(integration.id, workspaceId, { configuration: mergedConfig });

    res.json({
      success: true,
      data: {
        ...updated,
        credentials: undefined,
        hasCredentials: !!updated?.credentials,
      },
    });
  } catch (err: any) {
    console.error("Failed to update integration config:", err);
    res.status(500).json({ success: false, error: "Failed to update integration config" });
  }
});

/**
 * DELETE /:id — Disconnect an integration
 * Admin-only
 */
router.delete("/:id", requireAdmin, async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const integrationList = await getWorkspaceIntegrations(workspaceId);
    const integration = integrationList.find((i) => i.id === String(req.params.id));
    if (!integration) {
      return res.status(404).json({ success: false, error: "Integration not found" });
    }

    // For Composio-substrate integrations, also remove the remote connected account
    // before deleting the local row. disconnectComposioApp handles the Composio API call
    // (ownership-verified) and then deletes the local row itself, so we skip the
    // separate deleteIntegration call to avoid a double-delete race.
    if ((integration as any).substrate === "composio") {
      try {
        await disconnectComposioApp(workspaceId, integration.integrationType);
      } catch (composioErr) {
        console.error("[Integrations] Composio remote disconnect failed (continuing with local delete):", composioErr);
        // Fall through: ensure local row is cleaned up even if remote call fails.
        await deleteIntegrationInWorkspace(integration.id, workspaceId);
      }
    } else {
      await deleteIntegrationInWorkspace(integration.id, workspaceId);
    }

    // Best-effort audit trail — disconnect is destructive and worth logging.
    // Capture identifying metadata BEFORE delete since the row is gone after.
    try {
      await createAuditLog({
        workspaceId,
        userId: req.user?.id,
        action: "integration_disconnected",
        entityType: "integration",
        entityId: integration.id,
        metadata: {
          integrationType: integration.integrationType,
          integrationName: integration.integrationName,
          connectedAt: integration.createdAt,
        },
        ipAddress: clientIp(req),
      });
    } catch (auditErr) {
      console.error("[Integrations] Failed to write audit log on disconnect:", auditErr);
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error("Failed to disconnect integration:", err);
    res.status(500).json({ success: false, error: "Failed to disconnect integration" });
  }
});

/**
 * POST /:id/test — Test integration connection validity
 */
router.post("/:id/test", requireAdmin, async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const integrationList = await getWorkspaceIntegrations(workspaceId);
    const integration = integrationList.find((i) => i.id === String(req.params.id));

    if (!integration) {
      return res.status(404).json({ success: false, error: "Integration not found" });
    }

    // A Composio row stores no native token: ask Composio for the account and
    // read one surface, the same check the 06:00 refresh runs. A non-active
    // account is marked error inside the probe.
    if (integration.substrate === "composio") {
      const probe = await probeComposioApp(integration).catch(() => null);
      return res.json({
        success: true,
        data: probe?.ok
          ? { connected: true, metadataRefreshed: false }
          : { connected: false, error: "Could not reach this app. Reconnect it if this keeps happening." },
      });
    }

    // Test by attempting to decrypt credentials, validate, and refresh metadata
    try {
      const creds = decryptCredentials(integration.credentials as string);
      if (!creds.access_token && !creds.token) {
        return res.json({ success: true, data: { connected: false, error: "No access token found" } });
      }

      // Re-fetch integration metadata (teams, projects, channels) to fix stale/missing config
      const configuration = await fetchIntegrationMetadata(integration.integrationType, creds);
      if (Object.keys(configuration).length > 0) {
        // Merge over the stored config like the OAuth callback does. Slack's
        // metadata is only { channels }; replacing wholesale dropped teamId /
        // teamName / notifyChannel / botEnabled and the bot could no longer
        // resolve events (H13, code review 2026-07-07).
        const existing = (integration.configuration ?? {}) as Record<string, unknown>;
        await updateIntegrationInWorkspace(integration.id, workspaceId, {
          configuration: { ...existing, ...configuration },
          status: "active",
        });
      }

      res.json({ success: true, data: { connected: true, metadataRefreshed: Object.keys(configuration).length > 0 } });
    } catch {
      await updateIntegrationInWorkspace(integration.id, workspaceId, { status: "error" });
      res.json({ success: true, data: { connected: false, error: "Credentials invalid or expired" } });
    }
  } catch (err: any) {
    console.error("Failed to test integration:", err);
    res.status(500).json({ success: false, error: "Failed to test integration" });
  }
});

// === Phase 1 Integration Intelligence: knowledge audit endpoints (admin/owner only) ===
//
// These three routes back the admin-side "what has Pace learned about this
// integration?" tile (T11 of the Pace Integration Intelligence plan, spec §5.6).
//
// Every read MUST funnel through paceKnowledgeScopeFilter (T4) to preserve the
// cross-tenant + cross-user zero-leakage guarantee. Every write is scoped by
// the integration's workspaceId to make cross-workspace knowledgeId targeting
// a no-op.

/**
 * GET /:id/knowledge — list R4 knowledge rows for this integration.
 *
 * Admin/owner only. Returns rows visible to the requesting user under the
 * workspace+user scope filter, ordered by confidence (desc) then most recent.
 */
router.get("/:id/knowledge", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const workspaceId = req.workspaceId!;
    const userId = req.user!.id;

    const integrationRows = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.id, id), eq(integrations.workspaceId, workspaceId)));

    if (integrationRows.length === 0) {
      return res.status(404).json({ success: false, error: "Integration not found" });
    }

    const integrationType = integrationRows[0].integrationType;

    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(
        and(
          paceKnowledgeScopeFilter({ workspaceId, currentUserId: userId }),
          eq(workspaceIntegrationKnowledge.integrationType, integrationType),
        ),
      )
      .orderBy(sql`confidence::numeric DESC, written_at DESC`);

    res.json({ success: true, data: { rows } });
  } catch (err) {
    console.error("[integrations] GET /:id/knowledge failed:", err);
    res.status(500).json({ success: false, error: "Failed to load integration knowledge" });
  }
});

/**
 * POST /:id/knowledge/:knowledgeId/archive — one-click revert/hide.
 *
 * Sets isArchived=true so the row drops out of paceKnowledgeScopeFilter and
 * disappears from Pace's view. The row stays in the table for audit purposes.
 * Workspace-scoped on both IDs — cross-workspace knowledgeIds are a no-op
 * (the WHERE clause won't match) rather than 404, which is fine: the GET above
 * is the audit source of truth and won't surface anything outside the workspace.
 */
router.post(
  "/:id/knowledge/:knowledgeId/archive",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const knowledgeId = String(req.params.knowledgeId);
      const workspaceId = req.workspaceId!;

      await db
        .update(workspaceIntegrationKnowledge)
        .set({ isArchived: true })
        .where(
          and(
            eq(workspaceIntegrationKnowledge.id, knowledgeId),
            eq(workspaceIntegrationKnowledge.workspaceId, workspaceId),
          ),
        );

      res.json({ success: true });
    } catch (err) {
      console.error("[integrations] archive knowledge failed:", err);
      res.status(500).json({ success: false, error: "Failed to archive knowledge row" });
    }
  },
);

/**
 * PATCH /:id/knowledge/:knowledgeId — edit value (becomes user_taught).
 *
 * Per the spec invariant: admin edits convert source → "user_taught" and
 * confidence → "1.00" (matches the insertIntegrationKnowledge storage helper
 * for user-edited rows). writtenByUserId / writtenAt are refreshed so the
 * audit log shows who taught Pace this and when.
 */
router.patch(
  "/:id/knowledge/:knowledgeId",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const knowledgeId = String(req.params.knowledgeId);
      const workspaceId = req.workspaceId!;
      const userId = req.user!.id;
      const newValue = req.body?.knowledgeValue;

      if (typeof newValue !== "string" || newValue.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: "knowledgeValue (non-empty string) required" });
      }

      await db
        .update(workspaceIntegrationKnowledge)
        .set({
          knowledgeValue: newValue,
          source: "user_taught",
          confidence: "1.00",
          writtenByUserId: userId,
          writtenAt: new Date(),
        })
        .where(
          and(
            eq(workspaceIntegrationKnowledge.id, knowledgeId),
            eq(workspaceIntegrationKnowledge.workspaceId, workspaceId),
          ),
        );

      res.json({ success: true });
    } catch (err) {
      console.error("[integrations] edit knowledge failed:", err);
      res.status(500).json({ success: false, error: "Failed to update knowledge row" });
    }
  },
);

export default router;
