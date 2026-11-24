// server/routes/integrations-catalog.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", email: "u@test.com", fullName: "U", isSystemAdmin: false };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = (req.headers["x-workspace-id"] as string) ?? "ws-1";
    req.workspaceRole = "owner";
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

const catalogMocks = vi.hoisted(() => ({
  getIntegrationCatalogForWorkspace: vi.fn(),
  getIntegrationCatalogCount: vi.fn(),
}));
vi.mock("../lib/integrations/catalog/catalog-store", () => catalogMocks);

// Stub db/pool + storage so importing the router doesn't open real connections.
vi.mock("../db", () => ({ db: {} as any, pool: {} as any }));
const storageMocks = vi.hoisted(() => ({
  getWorkspaceIntegrations: vi.fn().mockResolvedValue([]),
  isIntegrationTypeConnected: vi.fn(),
}));
vi.mock("../storage", () => storageMocks);

const autoDeriveMocks = vi.hoisted(() => ({ deriveActionsForApp: vi.fn() }));
vi.mock("../lib/integrations/composio/auto-derive", () => autoDeriveMocks);

// Stub additional modules imported by integrations.ts
const tierMocks = vi.hoisted(() => ({ getWorkspaceTier: vi.fn().mockResolvedValue("enterprise") }));
vi.mock("../lib/billing/tier-guard", () => ({
  requireConnector: () => (_req: any, _res: any, next: any) => next(),
  requireFeature: () => (_req: any, _res: any, next: any) => next(),
  getWorkspaceTier: tierMocks.getWorkspaceTier,
}));
vi.mock("../lib/oauth-state", () => ({
  createSignedState: vi.fn(),
  verifySignedState: vi.fn(),
}));
vi.mock("../lib/integrations/oauth-helpers", () => ({
  getOAuthUrl: vi.fn(),
  exchangeCodeForTokens: vi.fn(),
  encryptCredentials: vi.fn(),
  decryptCredentials: vi.fn(),
}));
vi.mock("../lib/pace/knowledge/scope-filter", () => ({
  paceKnowledgeScopeFilter: vi.fn().mockReturnValue(undefined),
}));

import integrationRoutes from "./integrations";
import { isCloud } from "../test-support/edition";
// Paid: the Composio router is not in the public copy.
const integrationsComposioRoutes = isCloud ? (await import("./integrations-composio")).default : { stack: [] };

function findHandlers(method: "get" | "post", path: string) {
  // The Composio routes (rederive) load lazily inside the integrations router, so look in their own router too.
  const stack = [integrationRoutes, integrationsComposioRoutes].flatMap((r: any) => r.stack) as any[];
  for (const layer of stack) {
    if (layer.route?.path === path && layer.route.methods?.[method]) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error(`${method.toUpperCase()} ${path} not found`);
}

function makeRes() {
  const json = vi.fn();
  const status = vi.fn().mockReturnThis();
  const setHeader = vi.fn();
  return { json, status, setHeader } as any;
}

describe("GET /catalog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns catalog rows for the workspace", async () => {
    catalogMocks.getIntegrationCatalogForWorkspace.mockResolvedValue([
      { catalogKey: "jira", displayName: "Jira", category: "productivity",
        status: "supported_now", logoUrl: null,
        capabilityBlurb: "x", connected: true },
    ]);
    catalogMocks.getIntegrationCatalogCount.mockResolvedValue(1);
    const handlers = findHandlers("get", "/catalog");
    const req: any = { workspaceId: "ws-1", user: { id: "user-1" }, query: {} };
    const res = makeRes();
    // run only the final handler (middleware mocked separately on the router.use chain)
    await handlers[handlers.length - 1](req, res, () => {});
    expect(catalogMocks.getIntegrationCatalogForWorkspace).toHaveBeenCalledWith("ws-1", expect.any(Object));
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: {
        entries: [expect.objectContaining({ catalogKey: "jira", connected: true })],
        total: 1,
      },
    });
  });

  // protects=the catalog tells the client which tools the workspace's tier does not connect, and which feature each needs;
  // fails_when=a tool the tier is refused reads as connectable (the click would end in a 403), or one it connects reads as locked.
  it.each([
    ["free", { github: undefined, linear: undefined, jira: undefined, slack: "slackBot", clickup: "composioApps", hubspot: "composioApps" }],
    ["pro", { github: undefined, linear: undefined, jira: undefined, slack: undefined, clickup: "composioApps", hubspot: "composioApps" }],
    ["pro_plus", { github: undefined, linear: undefined, jira: undefined, slack: undefined, clickup: undefined, hubspot: undefined }],
  ])("marks what the %s tier does not connect with the feature it needs", async (tier, expected) => {
    tierMocks.getWorkspaceTier.mockResolvedValueOnce(tier);
    catalogMocks.getIntegrationCatalogForWorkspace.mockResolvedValue(
      Object.keys(expected).map((catalogKey) => ({ catalogKey, displayName: catalogKey, status: "supported_now", connected: false })),
    );
    catalogMocks.getIntegrationCatalogCount.mockResolvedValue(6);
    const handlers = findHandlers("get", "/catalog");
    const res = makeRes();
    await handlers[handlers.length - 1]({ workspaceId: "ws-1", user: { id: "user-1" }, query: {} } as any, res, () => {});
    expect(tierMocks.getWorkspaceTier).toHaveBeenCalledWith("ws-1");
    const { entries } = res.json.mock.calls[0][0].data;
    expect(Object.fromEntries(entries.map((e: any) => [e.catalogKey, e.lockedBy]))).toEqual(expected);
    // An unlocked entry carries no key at all, so the wire shape of an open catalog is unchanged.
    expect(entries.filter((e: any) => "lockedBy" in e).map((e: any) => e.catalogKey)).toEqual(
      Object.keys(expected).filter((key) => (expected as Record<string, unknown>)[key]),
    );
  });

  it("500s on store error", async () => {
    catalogMocks.getIntegrationCatalogForWorkspace.mockRejectedValue(new Error("boom"));
    const handlers = findHandlers("get", "/catalog");
    const req: any = { workspaceId: "ws-1", user: { id: "user-1" }, query: {} };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: expect.any(String) });
  });

  it("forwards parsed query params to the store (strings coerced to numbers)", async () => {
    catalogMocks.getIntegrationCatalogForWorkspace.mockResolvedValue([]);
    catalogMocks.getIntegrationCatalogCount.mockResolvedValue(0);
    const handlers = findHandlers("get", "/catalog");
    const req: any = {
      workspaceId: "ws-1",
      user: { id: "user-1" },
      query: { status: "supported_now", category: "crm", search: "jira", limit: "5", offset: "10" },
    };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(catalogMocks.getIntegrationCatalogForWorkspace).toHaveBeenCalledWith("ws-1", {
      status: "supported_now",
      category: "crm",
      search: "jira",
      connectedOnly: false,
      connectable: false,
      keys: undefined,
      limit: 5,
      offset: 10,
    });
    expect(catalogMocks.getIntegrationCatalogCount).toHaveBeenCalledWith("ws-1", {
      status: "supported_now",
      category: "crm",
      search: "jira",
    });
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: { entries: [], total: 0 },
    });
  });

  it("forwards connectedOnly=true to the list store only (not the count)", async () => {
    catalogMocks.getIntegrationCatalogForWorkspace.mockResolvedValue([]);
    catalogMocks.getIntegrationCatalogCount.mockResolvedValue(0);
    const handlers = findHandlers("get", "/catalog");
    const req: any = { workspaceId: "ws-1", user: { id: "user-1" }, query: { connectedOnly: "true" } };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(catalogMocks.getIntegrationCatalogForWorkspace).toHaveBeenCalledWith("ws-1", expect.objectContaining({ connectedOnly: true }));
    expect(catalogMocks.getIntegrationCatalogCount).toHaveBeenCalledWith("ws-1", expect.not.objectContaining({ connectedOnly: expect.anything() }));
  });
});

describe.runIf(isCloud)("POST /catalog/:catalogKey/rederive", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { delete process.env.PACE_CAPABILITY_SURFACE_ENABLED; });

  it("404 when flag off", async () => {
    delete process.env.PACE_CAPABILITY_SURFACE_ENABLED;
    const handlers = findHandlers("post", "/catalog/:catalogKey/rederive");
    const req: any = { workspaceId: "ws-1", params: { catalogKey: "asana" }, query: {} };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(res.status).toHaveBeenCalledWith(404);
    expect(autoDeriveMocks.deriveActionsForApp).not.toHaveBeenCalled();
  });

  it("409 when flag on but app not connected", async () => {
    process.env.PACE_CAPABILITY_SURFACE_ENABLED = "true";
    storageMocks.isIntegrationTypeConnected.mockResolvedValue(false);
    const handlers = findHandlers("post", "/catalog/:catalogKey/rederive");
    const req: any = { workspaceId: "ws-1", params: { catalogKey: "asana" }, query: {} };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(res.status).toHaveBeenCalledWith(409);
    expect(autoDeriveMocks.deriveActionsForApp).not.toHaveBeenCalled();
  });

  it("200 + force-rederive (lowercased key) when flag on and connected", async () => {
    process.env.PACE_CAPABILITY_SURFACE_ENABLED = "true";
    storageMocks.isIntegrationTypeConnected.mockResolvedValue(true);
    autoDeriveMocks.deriveActionsForApp.mockResolvedValue({ derived: 3, dropped: 0 });
    const handlers = findHandlers("post", "/catalog/:catalogKey/rederive");
    const req: any = { workspaceId: "ws-1", params: { catalogKey: "Asana" }, query: {} };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(storageMocks.isIntegrationTypeConnected).toHaveBeenCalledWith("ws-1", "asana");
    expect(autoDeriveMocks.deriveActionsForApp).toHaveBeenCalledWith("asana", { force: true });
    expect(res.json).toHaveBeenCalledWith({ success: true, data: { retriggered: true } });
  });

  it("still returns 200 (fire-and-forget) when the derive rejects", async () => {
    process.env.PACE_CAPABILITY_SURFACE_ENABLED = "true";
    storageMocks.isIntegrationTypeConnected.mockResolvedValue(true);
    autoDeriveMocks.deriveActionsForApp.mockRejectedValue(new Error("pool exhausted"));
    const handlers = findHandlers("post", "/catalog/:catalogKey/rederive");
    const req: any = { workspaceId: "ws-1", params: { catalogKey: "asana" }, query: {} };
    const res = makeRes();
    await handlers[handlers.length - 1](req, res, () => {});
    expect(res.json).toHaveBeenCalledWith({ success: true, data: { retriggered: true } });
    // give the swallowed rejection a tick to settle so it can't leak as an unhandledRejection
    await new Promise((r) => setTimeout(r, 0));
  });
});
