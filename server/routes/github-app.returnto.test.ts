/**
 * Tests for the returnTo allowlist in github-app.ts.
 *
 * Security crux: the /install-url + callback must ONLY redirect to
 * allowlisted destinations (/onboarding, /integrations). Anything else
 * falls back to /integrations (open-redirect defense).
 *
 * Strategy: use the REAL createSignedState/verifySignedState with a fixed
 * SESSION_SECRET so round-trips are deterministic. Mock auth middleware +
 * isGithubAppConfigured + buildInstallUrl + the GitHub Octokit call so the
 * tests are pure unit tests with no network I/O.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// Must set env before any module import that reads SESSION_SECRET.
vi.hoisted(() => {
  process.env.SESSION_SECRET = "test-secret-for-returnto";
  process.env.JWT_SECRET ||= "test-jwt-secret";
});

// ---- Mock auth middleware -------------------------------------------------------
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = "ws-1";
    next();
  },
  // The pull request routes mounted under this router name it at import.
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

// ---- Mock tier guard (always pass) -------------------------------------------
vi.mock("../lib/billing/tier-guard", () => ({
  requireFeature: () => (_req: any, _res: any, next: any) => next(),
}));

// ---- Mock GitHub App client ---------------------------------------------------
vi.mock("../lib/integrations/github-app/client", () => ({
  isGithubAppConfigured: vi.fn(() => true),
  buildInstallUrl: vi.fn((state: string) => `https://github.com/apps/test/installations/new?state=${state}`),
  listInstallationRepos: vi.fn(),
  listRepoBranches: vi.fn(),
}));

// ---- Mock storage (upsertGithubInstallation) ----------------------------------
vi.mock("../storage", () => ({
  // Resolves a row by default: since C7, `undefined` means "installation is
  // bound to another workspace" and the callback redirects to an error.
  upsertGithubInstallation: vi.fn().mockResolvedValue({ id: "gi-1", workspaceId: "ws-1", installationId: "42" }),
  // The caller is a member of the workspace the state names, unless a test says not.
  getWorkspaceMember: vi.fn().mockResolvedValue({ role: "editor" }),
  getGithubInstallationByWorkspace: vi.fn(),
  getActiveMappingsForInitiative: vi.fn(),
  listActiveMappingsForWorkspace: vi.fn(),
  listProposedMappingsForWorkspace: vi.fn(),
  createMapping: vi.fn(),
  setMappingStatus: vi.fn(),
  deleteMapping: vi.fn(),
}));

// ---- The trial end lock read: open unless a test says otherwise ---------------
const lockRead = vi.hoisted(() => ({ locked: vi.fn(async (_id: string) => false) }));
vi.mock("../lib/billing/trial-manager", async (orig) => ({
  ...(await orig<typeof import("../lib/billing/trial-manager")>()),
  isWorkspaceIdLocked: (id: string) => lockRead.locked(id),
}));

// ---- Mock DB (not used in these paths, but imported at module level) ----------
vi.mock("../db", () => ({
  db: { select: vi.fn(), transaction: vi.fn() },
}));

// Import after mocks are set up.
import { createSignedState } from "../lib/oauth-state";
import { githubCallbackRouter } from "./github-app";
import githubRouter from "./github-app";
import { getWorkspaceMember, upsertGithubInstallation } from "../storage";
import { buildInstallUrl } from "../lib/integrations/github-app/client";

// ============================================================================
// Helpers to simulate Express request + response
// ============================================================================
function makeReq(overrides: Partial<Request> & { query?: Record<string, string> } = {}): Request {
  return {
    query: {},
    params: {},
    body: {},
    headers: {},
    user: { id: "user-1" } as any,
    workspaceId: "ws-1",
    ...overrides,
  } as unknown as Request;
}

function makeRes() {
  const res: Partial<Response> & { _redirectTo?: string; _json?: any; _status?: number } = {};
  res.redirect = vi.fn((url: string) => {
    res._redirectTo = url;
    return res as Response;
  });
  res.json = vi.fn((body: any) => {
    res._json = body;
    return res as Response;
  });
  res.status = vi.fn((code: number) => {
    res._status = code;
    return res as Response;
  });
  return res;
}

// ============================================================================
// Helper: extract the handler fn from githubCallbackRouter
// ============================================================================
function getCallbackHandler() {
  // githubCallbackRouter has requireAuth (index 0) + async handler (index 1)
  const layer = (githubCallbackRouter as any).stack.find(
    (l: any) => l.route?.path === "/callback"
  );
  if (!layer) throw new Error("callback route not found");
  // The last handler in the route stack is the async handler
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle as (req: Request, res: Response) => Promise<void>;
}

function getInstallUrlHandler() {
  const layer = (githubRouter as any).stack.find(
    (l: any) => l.route?.path === "/install-url"
  );
  if (!layer) throw new Error("/install-url route not found");
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle as (req: Request, res: Response) => Promise<void>;
}

// ============================================================================
// Mock the GitHub App octokit (used inside callback handler)
// ============================================================================
function mockOctokitInstall(installationId = 42) {
  vi.doMock("../lib/integrations/github-app/client", async (importOriginal) => {
    const orig = await importOriginal<typeof import("../lib/integrations/github-app/client")>();
    return {
      ...orig,
      getAppOctokit: vi.fn().mockResolvedValue({
        request: vi.fn().mockResolvedValue({
          data: {
            account: { login: "testuser", type: "User" },
            id: installationId,
          },
        }),
      }),
    };
  });
}

// ============================================================================
// Tests
// ============================================================================

describe("github-app /install-url — returnTo allowlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("includes returnTo=/onboarding in the signed state when it is allowed", async () => {
    const handler = getInstallUrlHandler();
    const req = makeReq({ query: { returnTo: "/onboarding" } });
    const res = makeRes();

    await handler(req, res as Response);

    // buildInstallUrl was called with a state that decodes to contain returnTo
    expect(buildInstallUrl).toHaveBeenCalledOnce();
    const stateArg = vi.mocked(buildInstallUrl).mock.calls[0][0];

    // Decode the state to assert the payload
    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(stateArg);
    expect(decoded).not.toBeNull();
    expect(decoded!.returnTo).toBe("/onboarding");
  });

  it("includes returnTo=/onboarding/goals, the quick start, in the signed state", async () => {
    const handler = getInstallUrlHandler();
    await handler(makeReq({ query: { returnTo: "/onboarding/goals" } }), makeRes() as Response);

    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(vi.mocked(buildInstallUrl).mock.calls[0][0]);
    expect(decoded!.returnTo).toBe("/onboarding/goals");
  });

  it("does NOT include an off-allowlist returnTo=/evil.com in the state (falls back to /integrations)", async () => {
    const handler = getInstallUrlHandler();
    const req = makeReq({ query: { returnTo: "/evil.com" } });
    const res = makeRes();

    await handler(req, res as Response);

    expect(buildInstallUrl).toHaveBeenCalledOnce();
    const stateArg = vi.mocked(buildInstallUrl).mock.calls[0][0];

    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(stateArg);
    expect(decoded).not.toBeNull();
    // Must NOT be the attacker value — must be safe default
    expect(decoded!.returnTo).toBe("/integrations");
    expect(decoded!.returnTo).not.toBe("/evil.com");
  });

  it("does NOT include returnTo=//evil.com (protocol-relative redirect) in the state", async () => {
    const handler = getInstallUrlHandler();
    const req = makeReq({ query: { returnTo: "//evil.com" } });
    const res = makeRes();

    await handler(req, res as Response);

    const stateArg = vi.mocked(buildInstallUrl).mock.calls[0][0];
    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(stateArg);
    expect(decoded!.returnTo).toBe("/integrations");
  });

  it("does NOT include returnTo=https://evil.com in the state", async () => {
    const handler = getInstallUrlHandler();
    const req = makeReq({ query: { returnTo: "https://evil.com" } });
    const res = makeRes();

    await handler(req, res as Response);

    const stateArg = vi.mocked(buildInstallUrl).mock.calls[0][0];
    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(stateArg);
    expect(decoded!.returnTo).toBe("/integrations");
  });

  it("does NOT include returnTo=/onboarding/../etc (path traversal) in the state", async () => {
    const handler = getInstallUrlHandler();
    const req = makeReq({ query: { returnTo: "/onboarding/../etc" } });
    const res = makeRes();

    await handler(req, res as Response);

    const stateArg = vi.mocked(buildInstallUrl).mock.calls[0][0];
    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(stateArg);
    expect(decoded!.returnTo).toBe("/integrations");
  });

  it("falls back to /integrations when returnTo is absent", async () => {
    const handler = getInstallUrlHandler();
    const req = makeReq({ query: {} });
    const res = makeRes();

    await handler(req, res as Response);

    const stateArg = vi.mocked(buildInstallUrl).mock.calls[0][0];
    const { verifySignedState } = await import("../lib/oauth-state");
    const decoded = verifySignedState(stateArg);
    expect(decoded!.returnTo).toBe("/integrations");
  });
});

describe("github-app callback — returnTo redirect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Mock the dynamic import inside the callback handler
    vi.doMock("../lib/integrations/github-app/client", async (importOriginal) => {
      const orig = await importOriginal<typeof import("../lib/integrations/github-app/client")>();
      return {
        ...orig,
        getAppOctokit: vi.fn().mockResolvedValue({
          request: vi.fn().mockResolvedValue({
            data: {
              account: { login: "testuser", type: "User" },
              id: 42,
            },
          }),
        }),
      };
    });
  });

  function buildState(payload: Record<string, unknown>) {
    return createSignedState(payload);
  }

  it("redirects to /onboarding?github=installed when returnTo=/onboarding is in state", async () => {
    const handler = getCallbackHandler();
    const state = buildState({ workspaceId: "ws-1", userId: "user-1", returnTo: "/onboarding", ts: Date.now() });
    const req = makeReq({
      query: { installation_id: "42", setup_action: "install", state },
    });
    const res = makeRes();

    await handler(req, res as Response);

    expect(res._redirectTo).toMatch(/^\/onboarding\?github=installed/);
    expect(res._redirectTo).not.toMatch(/^\/integrations/);
  });

  // protects=a locked workspace connects nothing new (D7); fails_when=the callback skips the lock and stores the installation.
  it("redirects with trial_ended and stores nothing for a locked workspace", async () => {
    lockRead.locked.mockResolvedValueOnce(true);
    const handler = getCallbackHandler();
    const state = buildState({ workspaceId: "ws-1", userId: "user-1", returnTo: "/onboarding", ts: Date.now() });
    const res = makeRes();
    await handler(makeReq({ query: { installation_id: "42", setup_action: "install", state } }), res as Response);
    expect(res._redirectTo).toBe("/integrations?github=error&reason=trial_ended");
    expect(upsertGithubInstallation).not.toHaveBeenCalled();
  });

  it("C7: redirects with an error, not github=installed, when the installation is bound to another workspace", async () => {
    // upsertGithubInstallation returns undefined when the installation row
    // belongs to a different workspace (see storage.github-installation.test.ts).
    vi.mocked(upsertGithubInstallation).mockResolvedValueOnce(undefined as any);
    const handler = getCallbackHandler();
    const state = buildState({ workspaceId: "ws-attacker", userId: "user-1", returnTo: "/onboarding", ts: Date.now() });
    const req = makeReq({
      query: { installation_id: "42", setup_action: "install", state },
    });
    const res = makeRes();

    await handler(req, res as Response);

    // The error goes back to the page the install began on, where it is shown.
    // It used to go to Integrations, which left the first run looking untouched.
    expect(res._redirectTo).toBe("/onboarding?github=error&reason=installation_already_linked");
  });

  it("returns to the quick start, on success and on failure alike", async () => {
    const handler = getCallbackHandler();
    const state = buildState({ workspaceId: "ws-1", userId: "user-1", returnTo: "/onboarding/goals", ts: Date.now() });
    const query = { installation_id: "42", setup_action: "install", state };

    const ok = makeRes();
    await handler(makeReq({ query }), ok as Response);
    expect(ok._redirectTo).toBe("/onboarding/goals?github=installed&action=install");

    vi.mocked(upsertGithubInstallation).mockRejectedValueOnce(new Error("db down"));
    const failed = makeRes();
    await handler(makeReq({ query }), failed as Response);
    expect(failed._redirectTo).toBe("/onboarding/goals?github=error&reason=callback_failed&detail=db%20down");
  });

  it("sends a failure to /integrations when the state names a page off the list", async () => {
    vi.mocked(upsertGithubInstallation).mockResolvedValueOnce(undefined as any);
    const handler = getCallbackHandler();
    const state = buildState({ workspaceId: "ws-1", userId: "user-1", returnTo: "//evil.com", ts: Date.now() });
    const res = makeRes();

    await handler(makeReq({ query: { installation_id: "42", setup_action: "install", state } }), res as Response);

    expect(res._redirectTo).toBe("/integrations?github=error&reason=installation_already_linked");
  });

  it("redirects to /integrations?github=installed when returnTo is off-allowlist", async () => {
    const handler = getCallbackHandler();
    // Even if an attacker forges a state with an off-allowlist returnTo (impossible via HMAC
    // but the callback must also sanitize what it decodes).
    const state = buildState({ workspaceId: "ws-1", userId: "user-1", returnTo: "/evil.com", ts: Date.now() });
    const req = makeReq({
      query: { installation_id: "42", setup_action: "install", state },
    });
    const res = makeRes();

    await handler(req, res as Response);

    expect(res._redirectTo).toMatch(/^\/integrations\?github=installed/);
    expect(res._redirectTo).not.toMatch(/evil/);
  });

  it("redirects to /integrations?github=installed when returnTo is absent (legacy state)", async () => {
    const handler = getCallbackHandler();
    const state = buildState({ workspaceId: "ws-1", userId: "user-1", ts: Date.now() });
    const req = makeReq({
      query: { installation_id: "42", setup_action: "install", state },
    });
    const res = makeRes();

    await handler(req, res as Response);

    expect(res._redirectTo).toMatch(/^\/integrations\?github=installed/);
  });

  it("redirects to /integrations on missing_installation_id (before state decode — no returnTo)", async () => {
    const handler = getCallbackHandler();
    const req = makeReq({ query: {} }); // no installation_id
    const res = makeRes();

    await handler(req, res as Response);

    expect(res._redirectTo).toMatch(/^\/integrations\?github=error&reason=missing_installation_id/);
  });

  it("redirects to /integrations on missing_state (before state decode — no returnTo)", async () => {
    const handler = getCallbackHandler();
    const req = makeReq({ query: { installation_id: "42" } }); // no state
    const res = makeRes();

    await handler(req, res as Response);

    expect(res._redirectTo).toMatch(/^\/integrations\?github=error&reason=missing_state/);
  });

  it("redirects to /integrations on invalid_state (tampered state)", async () => {
    const handler = getCallbackHandler();
    const req = makeReq({ query: { installation_id: "42", state: "tampered.invalidsig" } });
    const res = makeRes();

    await handler(req, res as Response);

    expect(res._redirectTo).toMatch(/^\/integrations\?github=error&reason=invalid_state/);
  });
  // fails_when=an install state works for someone other than who asked for it,
  // after its hour, or for someone no longer in the workspace
  it.each([
    ["someone else's", { userId: "user-2", ts: Date.now() }, true],
    ["an expired", { userId: "user-1", ts: Date.now() - 61 * 60 * 1000 }, true],
    ["a former member's", { userId: "user-1", ts: Date.now() }, false],
  ])("refuses %s state and binds nothing", async (_case, extra, stillMember) => {
    if (!stillMember) vi.mocked(getWorkspaceMember).mockResolvedValueOnce(undefined);
    const state = buildState({ workspaceId: "ws-1", returnTo: "/onboarding", ...extra });
    const res = makeRes();
    await getCallbackHandler()(makeReq({ query: { installation_id: "42", setup_action: "install", state } }), res as Response);
    expect(res._redirectTo).toMatch(/github=error&reason=invalid_state/);
    expect(upsertGithubInstallation).not.toHaveBeenCalled();
  });
});
