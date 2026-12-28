/**
 * backlog.md: "integrations.last_synced_at not set on OAuth create-path",
 * the reconnect-as-fresh-create branch in oauthCallbackRouter.get("/:type")
 * must set lastSyncedAt the same way the reconnect-as-update branch does,
 * so a freshly connected integration doesn't show "Never synced".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
const state = vi.hoisted(() => ({ verify: vi.fn(), create: vi.fn() }));
vi.mock("../lib/oauth-state", () => ({ createSignedState: state.create, verifySignedState: state.verify }));
const storageMock = vi.hoisted(() => ({
  getWorkspaceIntegrations: vi.fn(),
  isIntegrationTypeConnected: vi.fn().mockResolvedValue(false),
  getConnectedComposioIntegrations: vi.fn(),
  getIntegrationByType: vi.fn(),
  createIntegration: vi.fn(async () => ({ id: "int-new" })),
  createAuditLog: vi.fn(async () => undefined),
  getWorkspaceMember: vi.fn(),
}));
vi.mock("../storage", () => storageMock);
const scopedMock = vi.hoisted(() => ({
  updateIntegrationInWorkspace: vi.fn(async () => ({})),
  deleteIntegrationInWorkspace: vi.fn(),
}));
vi.mock("../storage-scoped", () => scopedMock);
vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../lib/integrations/catalog/catalog-store", () => ({
  getIntegrationCatalogForWorkspace: vi.fn(),
  getIntegrationCatalogCount: vi.fn(),
}));
vi.mock("../lib/billing/tier-guard", () => ({ requireConnector: () => (_req: any, _res: any, n: any) => n() }));
const oauthHelpers = vi.hoisted(() => ({
  getOAuthUrl: vi.fn(),
  exchangeCodeForTokens: vi.fn(async () => ({ access_token: "tok" })),
  encryptCredentials: vi.fn(() => "encrypted-blob"),
  decryptCredentials: vi.fn(),
}));
vi.mock("../lib/integrations/oauth-helpers", () => oauthHelpers);
vi.mock("../lib/pace/knowledge/scope-filter", () => ({ paceKnowledgeScopeFilter: vi.fn().mockReturnValue(undefined) }));
// The connect rescan: the real rescanWorkspace (spied), the detector pass mocked.
const rerun = vi.hoisted(() => ({ runDetectorPass: vi.fn(async (_ws: string, _now: Date): Promise<{ raised: number }> => ({ raised: 0 })) }));
vi.mock("../lib/onboarding/detectors/rerun", () => rerun);
const rescan = vi.hoisted(() => ({ spy: vi.fn() }));
vi.mock("../lib/signals/ingest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/signals/ingest")>();
  rescan.spy.mockImplementation(actual.rescanWorkspace);
  return { ...actual, rescanWorkspace: rescan.spy };
});

const lockState = vi.hoisted(() => ({ locked: false }));
vi.mock("../lib/billing/trial-manager", async (orig) => ({
  ...(await orig<typeof import("../lib/billing/trial-manager")>()),
  isWorkspaceIdLocked: async () => lockState.locked,
}));

import { oauthCallbackRouter } from "./integrations";

function callbackHandler() {
  for (const l of (oauthCallbackRouter as any).stack) {
    if (l.route?.path === "/:type" && l.route.methods?.get) return l.route.stack.at(-1).handle;
  }
  throw new Error("GET /:type not found");
}
function res() {
  const r: any = { json: vi.fn(), status: vi.fn(() => r), send: vi.fn(), setHeader: vi.fn() };
  return r;
}

describe("GET /api/integrations/callback/:type (oauthCallbackRouter)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // No live provider calls: the metadata fetch for linear and jira answers not ok, so it reads {}.
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    state.verify.mockReturnValue({ workspaceId: "ws-1", type: "github", userId: "u1", ts: Date.now() });
    storageMock.getWorkspaceMember.mockResolvedValue({ role: "admin" });
    storageMock.getIntegrationByType.mockResolvedValue(undefined);
    storageMock.createIntegration.mockResolvedValue({ id: "int-new" });
  });

  // protects=a connect started before the trial ended saves no credentials after it (D7);
  // fails_when=the native callback drops its lock check, as the GitHub one has.
  it("saves nothing for a workspace whose trial ended", async () => {
    lockState.locked = true;
    try {
      const r = res();
      await callbackHandler()({ params: { type: "github" }, query: { code: "abc", state: "signed" }, ip: "1.2.3.4" } as any, r, () => {});
      expect(r.status).toHaveBeenCalledWith(402);
      expect(storageMock.createIntegration).not.toHaveBeenCalled();
    } finally {
      lockState.locked = false;
    }
  });

  it("sets lastSyncedAt on a fresh connect, not just on reconnect-as-update", async () => {
    const req: any = { params: { type: "github" }, query: { code: "abc", state: "signed" }, ip: "1.2.3.4" };
    await callbackHandler()(req, res(), () => {});

    expect(storageMock.createIntegration).toHaveBeenCalledTimes(1);
    const payload = storageMock.createIntegration.mock.calls[0][0];
    expect(payload.lastSyncedAt).toBeInstanceOf(Date);
  });

  it("a native reconnect over a Composio row makes the row native and drops the dead Composio account id", async () => {
    // Prod 2026-09-16: Acme's Linear row (substrate composio, May account) was reconnected
    // through native OAuth; the row kept substrate=composio + the dead account id, so every
    // Composio-gated read hit a 401 while the card said Connected.
    storageMock.getIntegrationByType.mockResolvedValue({ id: "int-1", substrate: "composio", composioConnectedAccountId: "ca_dead" });
    state.verify.mockReturnValue({ workspaceId: "ws-1", type: "linear", userId: "u1", ts: Date.now() });
    const req: any = { params: { type: "linear" }, query: { code: "abc", state: "signed" }, ip: "1.2.3.4" };
    await callbackHandler()(req, res(), () => {});

    expect(scopedMock.updateIntegrationInWorkspace).toHaveBeenCalledTimes(1);
    const [id, ws, data] = scopedMock.updateIntegrationInWorkspace.mock.calls[0];
    expect([id, ws]).toEqual(["int-1", "ws-1"]);
    expect(data).toEqual(expect.objectContaining({ status: "active", substrate: "native", composioConnectedAccountId: null }));
  });

  it("does not save an unusable Jira connection when site discovery fails", async () => {
    state.verify.mockReturnValue({ workspaceId: "ws-1", type: "jira", userId: "u1", ts: Date.now() });
    const r = res();
    await callbackHandler()({ params: { type: "jira" }, query: { code: "abc", state: "signed" } } as any, r, () => {});
    expect(r.status).toHaveBeenCalledWith(502);
    expect(storageMock.createIntegration).not.toHaveBeenCalled();
    expect(scopedMock.updateIntegrationInWorkspace).not.toHaveBeenCalled();
  });

  it("a native reconnect over a native row leaves substrate alone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json([{ id: "site" }]))
      .mockResolvedValueOnce(Response.json({ values: [] })));
    storageMock.getIntegrationByType.mockResolvedValue({ id: "int-1", substrate: "native", composioConnectedAccountId: null });
    state.verify.mockReturnValue({ workspaceId: "ws-1", type: "jira", userId: "u1", ts: Date.now() });
    const req: any = { params: { type: "jira" }, query: { code: "abc", state: "signed" }, ip: "1.2.3.4" };
    await callbackHandler()(req, res(), () => {});
    const data = scopedMock.updateIntegrationInWorkspace.mock.calls[0][2];
    expect(data).not.toHaveProperty("substrate");
    expect(data).not.toHaveProperty("composioConnectedAccountId");
  });
  // fails_when=a state kept past its window, or started by someone who is no
  // longer an admin there, still connects the workspace to an account
  it.each([
    ["older than 15 minutes", { ts: Date.now() - 16 * 60 * 1000 }, "admin"],
    ["with no time in it", { ts: undefined }, "admin"],
    ["started by someone now an editor", {}, "editor"],
    ["started by someone who left", {}, null],
  ])("refuses a state %s", async (_case, stateExtra, role) => {
    state.verify.mockReturnValue({ workspaceId: "ws-1", type: "linear", userId: "u1", ts: Date.now(), ...stateExtra });
    storageMock.getWorkspaceMember.mockResolvedValue(role ? { role } : undefined);
    const r = res();
    await callbackHandler()({ params: { type: "linear" }, query: { code: "abc", state: "signed" }, ip: "1.2.3.4" } as any, r, () => {});
    expect(r.status).toHaveBeenCalledWith(400);
    expect(oauthHelpers.exchangeCodeForTokens).not.toHaveBeenCalled();
    expect(scopedMock.updateIntegrationInWorkspace).not.toHaveBeenCalled();
    expect(storageMock.createIntegration).not.toHaveBeenCalled();
  });

  describe("connect rescan", () => {
    beforeEach(() => { vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "false"); });
    afterEach(() => { vi.unstubAllEnvs(); });
    const req = (): any => ({ params: { type: "github" }, query: { code: "abc", state: "signed" }, ip: "1.2.3.4" });

    it("runs the detector pass once for the workspace, after the row and the audit row", async () => {
      await callbackHandler()(req(), res(), () => {});

      await vi.waitFor(() => expect(rerun.runDetectorPass).toHaveBeenCalledWith("ws-1", expect.any(Date)));
      expect(rerun.runDetectorPass).toHaveBeenCalledTimes(1);
      const rescanAt = rescan.spy.mock.invocationCallOrder[0];
      expect(storageMock.createIntegration.mock.invocationCallOrder[0]).toBeLessThan(rescanAt);
      expect(storageMock.createAuditLog.mock.invocationCallOrder[0]).toBeLessThan(rescanAt);
    });

    it("a rejecting detector pass leaves the success page unchanged", async () => {
      rerun.runDetectorPass.mockRejectedValueOnce(new Error("pass down"));
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const r = res();

      await callbackHandler()(req(), r, () => {});

      expect(r.status).not.toHaveBeenCalled();
      expect(r.send).toHaveBeenCalledWith(expect.stringContaining("Github connected successfully"));
      await vi.waitFor(() => expect(errors).toHaveBeenCalledWith(expect.stringContaining("detector pass failed"), expect.any(Error)));
      errors.mockRestore();
    });

    it("a detector pass that never settles does not hold the success page", async () => {
      rerun.runDetectorPass.mockImplementationOnce(() => new Promise(() => {}));
      const r = res();

      await callbackHandler()(req(), r, () => {});

      expect(r.send).toHaveBeenCalledWith(expect.stringContaining("Github connected successfully"));
    });

    it("a failed code exchange does not rescan", async () => {
      oauthHelpers.exchangeCodeForTokens.mockResolvedValueOnce(null as any);
      const r = res();

      await callbackHandler()(req(), r, () => {});

      expect(r.status).toHaveBeenCalledWith(502);
      expect(rescan.spy).not.toHaveBeenCalled();
    });
  });
});
