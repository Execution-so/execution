/**
 * H13 (docs/code-review-2026-07-07.md): POST /:id/test replaced the whole
 * `configuration` with the freshly fetched metadata. For Slack that metadata
 * is only { channels }, so one click on "Test" dropped teamId / teamName /
 * notifyChannel / botEnabled and findWorkspaceBySlackTeamId could no longer
 * route events: the bot, slash commands and insight forwarding died silently.
 * The OAuth callback merges; this route must too.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _r: any, n: any) => { req.user = { id: "u1" }; n(); },
  requireWorkspace: (req: any, _r: any, n: any) => { req.workspaceId = "ws-1"; req.workspaceRole = "owner"; n(); },
  requireAdmin: (_req: any, _r: any, n: any) => n(),
}));
vi.mock("../lib/integrations/composio/connect", () => ({
  initiateComposioConnection: vi.fn(),
  lookupActiveConnection: vi.fn(),
  finalizeComposioConnection: vi.fn(),
  disconnectComposio: vi.fn(),
  ComposioAuthConfigUnsupportedError: class extends Error {},
}));
vi.mock("../lib/integrations/composio/client", () => ({ isComposioConfigured: () => true }));
vi.mock("../lib/oauth-state", () => ({ createSignedState: vi.fn(), verifySignedState: vi.fn() }));
const storageMock = vi.hoisted(() => ({
  getWorkspaceIntegrations: vi.fn(),
  isIntegrationTypeConnected: vi.fn().mockResolvedValue(false),
  getConnectedComposioIntegrations: vi.fn(),
}));
vi.mock("../storage", () => storageMock);
const scoped = vi.hoisted(() => ({
  updateIntegrationInWorkspace: vi.fn(async () => ({})),
  deleteIntegrationInWorkspace: vi.fn(),
}));
vi.mock("../storage-scoped", () => scoped);
vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../lib/integrations/catalog/catalog-store", () => ({
  getIntegrationCatalogForWorkspace: vi.fn(),
  getIntegrationCatalogCount: vi.fn(),
}));
vi.mock("../lib/billing/tier-guard", () => ({ requireConnector: () => (_req: any, _res: any, n: any) => n() }));
vi.mock("../lib/integrations/oauth-helpers", () => ({
  getOAuthUrl: vi.fn(),
  exchangeCodeForTokens: vi.fn(),
  encryptCredentials: vi.fn(),
  decryptCredentials: vi.fn(() => ({ access_token: "xoxb-test" })),
}));
vi.mock("../lib/pace/knowledge/scope-filter", () => ({ paceKnowledgeScopeFilter: vi.fn().mockReturnValue(undefined) }));
vi.mock("../lib/integrations/composio/execute", () => ({ runComposioRead: vi.fn() }));
const editionApps = vi.hoisted(() => ({ probeComposioApp: vi.fn() }));
vi.mock("../edition-apps", async (orig) => ({ ...(await orig<object>()), probeComposioApp: editionApps.probeComposioApp }));

import routes from "./integrations";

function handler(method: "post" | "get", path: string) {
  for (const l of (routes as any).stack) {
    if (l.route?.path === path && l.route.methods?.[method]) return l.route.stack.at(-1).handle;
  }
  throw new Error(`${method} ${path} not found`);
}
function res() {
  const r: any = { json: vi.fn(), status: vi.fn(() => r), setHeader: vi.fn() };
  return r;
}

const SLACK_ROW = {
  id: "int-1",
  workspaceId: "ws-1",
  integrationType: "slack",
  status: "active",
  credentials: "enc",
  configuration: { teamId: "T123", teamName: "Acme", notifyChannel: "C9", botEnabled: true, channels: [] },
};

describe("POST /:id/test keeps the stored configuration (H13)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMock.getWorkspaceIntegrations.mockResolvedValue([SLACK_ROW]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ ok: true, channels: [{ id: "C1", name: "general" }] }),
      })),
    );
  });

  it("merges refreshed Slack channels over the existing config instead of replacing it", async () => {
    const r = res();
    await handler("post", "/:id/test")({ workspaceId: "ws-1", params: { id: "int-1" } }, r, () => {});

    expect(r.json).toHaveBeenCalledWith({ success: true, data: { connected: true, metadataRefreshed: true } });
    expect(scoped.updateIntegrationInWorkspace).toHaveBeenCalledTimes(1);
    const [id, ws, patch] = scoped.updateIntegrationInWorkspace.mock.calls[0];
    expect([id, ws]).toEqual(["int-1", "ws-1"]);
    expect(patch.configuration).toEqual({
      teamId: "T123",
      teamName: "Acme",
      notifyChannel: "C9",
      botEnabled: true,
      channels: [{ id: "C1", name: "general" }],
    });
    expect(patch.status).toBe("active");
  });
});

// 2026-11-17, prod: Refresh on a Linear row connected through Composio said
// "No access token found". A Composio row stores no native token; the route
// must check the Composio account instead of decrypting credentials.
describe("POST /:id/test on a Composio row", () => {
  const COMPOSIO_ROW = { ...SLACK_ROW, integrationType: "linear", substrate: "composio", composioConnectedAccountId: "ca_1" };
  beforeEach(() => {
    vi.clearAllMocks();
    storageMock.getWorkspaceIntegrations.mockResolvedValue([COMPOSIO_ROW]);
  });

  it("reports connected when the Composio account answers", async () => {
    editionApps.probeComposioApp.mockResolvedValue({ ok: true, data: {} });
    const r = res();
    await handler("post", "/:id/test")({ workspaceId: "ws-1", params: { id: "int-1" } }, r, () => {});
    expect(editionApps.probeComposioApp).toHaveBeenCalledWith(COMPOSIO_ROW);
    expect(r.json).toHaveBeenCalledWith({ success: true, data: { connected: true, metadataRefreshed: false } });
  });

  it("asks for a reconnect when the account is not active or the read fails", async () => {
    const outcomes = [
      () => Promise.resolve(null),
      () => Promise.resolve({ ok: false, authExpired: false, retryable: true, reason: "x" }),
      () => Promise.reject(new Error("timeout")),
    ];
    for (const outcome of outcomes) {
      editionApps.probeComposioApp.mockImplementationOnce(outcome);
      const r = res();
      await handler("post", "/:id/test")({ workspaceId: "ws-1", params: { id: "int-1" } }, r, () => {});
      const data = r.json.mock.calls[0][0].data;
      expect(data.connected).toBe(false);
      expect(data.error).not.toMatch(/access token/i);
    }
  });
});
