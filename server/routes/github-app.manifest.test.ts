/**
 * The three routes that register the server's GitHub App through GitHub's
 * manifest flow: the status, the start, and the callback GitHub sends the
 * browser back to.
 *
 * The signed state is the real one (a fixed SESSION_SECRET), so what the start
 * hands out is what the callback is given. GitHub, the data volume and the
 * database are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.SESSION_SECRET = "test-secret-for-the-manifest-flow";
  process.env.JWT_SECRET ||= "test-jwt-secret";
  process.env.APP_URL = "https://okrs.example.com";
});

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../lib/billing/tier-guard", () => ({
  requireFeature: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../lib/integrations/github-app/client", () => ({
  isGithubAppConfigured: vi.fn(() => false),
  buildInstallUrl: vi.fn((state: string) => `https://github.com/apps/test/installations/new?state=${state}`),
  listInstallationRepos: vi.fn(),
  listRepoBranches: vi.fn(),
}));

// The manifest itself, the form's address and the server's address are the
// real ones. What reaches outside (GitHub, the disk, the database) is not.
vi.mock("../lib/integrations/github-app/app-registration", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/integrations/github-app/app-registration")>()),
  canRegisterGithubApp: vi.fn(() => true),
  isInstallWorkspace: vi.fn(async () => true),
  convertManifestCode: vi.fn(),
  storeGithubApp: vi.fn(),
}));

vi.mock("../storage", () => ({
  upsertGithubInstallation: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
  getActiveMappingsForInitiative: vi.fn(),
  listActiveMappingsForWorkspace: vi.fn(),
  listProposedMappingsForWorkspace: vi.fn(),
  createMapping: vi.fn(),
  setMappingStatus: vi.fn(),
  deleteMapping: vi.fn(),
  createAuditLog: vi.fn(async () => undefined),
  getWorkspaceMember: vi.fn(async () => ({ role: "owner" })),
}));

// The start reads the workspace's name for the app's name.
vi.mock("../db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ name: "Acme Rockets" }] }) }) }),
    transaction: vi.fn(),
  },
}));

import githubRouter, { githubCallbackRouter } from "./github-app";
import { createSignedState, verifySignedState } from "../lib/oauth-state";
import { buildInstallUrl, isGithubAppConfigured } from "../lib/integrations/github-app/client";
import {
  canRegisterGithubApp,
  convertManifestCode,
  isInstallWorkspace,
  storeGithubApp,
} from "../lib/integrations/github-app/app-registration";
import { createAuditLog, getWorkspaceMember } from "../storage";

const APP = {
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "execution-so-acme-1a2b",
  GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n",
  GITHUB_APP_WEBHOOK_SECRET: "hook-secret",
};
const REFUSED = "?github=error&reason=app_registration_failed";

type Session = { userId?: string; githubAppManifestNonce?: string };

function handlerOf(router: unknown, method: "get" | "post", path: string) {
  const layer = (router as any).stack.find((l: any) => l.route?.path === path && l.route.methods[method]);
  if (!layer) throw new Error(`${method} ${path} not found`);
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle as (req: Request, res: Response) => Promise<void>;
}

function makeReq(over: Record<string, unknown> = {}): Request {
  return {
    query: {},
    params: {},
    body: {},
    headers: {},
    user: { id: "user-1" },
    workspaceId: "ws-1",
    workspaceRole: "owner",
    session: { userId: "user-1" } as Session,
    ...over,
  } as unknown as Request;
}

function makeRes() {
  const res: { redirectTo?: string; body?: any; code: number } & Partial<Response> = { code: 200 };
  res.redirect = vi.fn((url: string) => {
    res.redirectTo = url;
  }) as any;
  res.json = vi.fn((body: any) => {
    res.body = body;
    return res as Response;
  }) as any;
  res.status = vi.fn((code: number) => {
    res.code = code;
    return res as Response;
  }) as any;
  return res;
}

const status = handlerOf(githubRouter, "get", "/app");
const start = handlerOf(githubRouter, "post", "/app/manifest");
const callback = handlerOf(githubCallbackRouter, "get", "/manifest/callback");

/** Runs the start as an owner and hands back what the browser would hold. */
async function started(body: Record<string, unknown> = {}) {
  const session: Session = { userId: "user-1" };
  const res = makeRes();
  await start(makeReq({ body, session }), res as Response);
  expect(res.code).toBe(200);
  const action = new URL(res.body.data.action);
  return { session, action, state: action.searchParams.get("state")!, manifest: JSON.parse(res.body.data.manifest) };
}

/** GitHub sending the browser back: the same session, the code and the state in the address. */
async function comeBack(session: Session | undefined, query: Record<string, unknown>) {
  const res = makeRes();
  await callback(makeReq({ session, query }), res as Response);
  return res.redirectTo;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(canRegisterGithubApp).mockReturnValue(true);
  vi.mocked(isInstallWorkspace).mockResolvedValue(true);
  vi.mocked(isGithubAppConfigured).mockReturnValue(false);
  vi.mocked(convertManifestCode).mockResolvedValue(APP);
  vi.mocked(storeGithubApp).mockImplementation(() => {});
  vi.mocked(getWorkspaceMember).mockResolvedValue({ role: "owner" } as any);
  vi.mocked(createAuditLog).mockResolvedValue(undefined as any);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /app", () => {
  const ask = async (over: Record<string, unknown> = {}) => {
    const res = makeRes();
    await status(makeReq(over), res as Response);
    return res.body;
  };

  it("tells an owner of the install's workspace that an app can be created from here", async () => {
    expect(await ask()).toEqual({
      success: true,
      data: { configured: false, canRegister: true, appUrl: "https://okrs.example.com" },
    });
  });

  it("says so too to an admin", async () => {
    expect((await ask({ workspaceRole: "admin" })).data.canRegister).toBe(true);
  });

  it.each(["editor", "viewer", undefined])("says no to a member who is not an admin (%s)", async (workspaceRole) => {
    expect((await ask({ workspaceRole })).data.canRegister).toBe(false);
  });

  it("says no in a workspace that is not the install's own", async () => {
    vi.mocked(isInstallWorkspace).mockResolvedValue(false);
    expect((await ask()).data.canRegister).toBe(false);
    expect(isInstallWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("says no on a server that cannot take one, and reports an app that is there", async () => {
    vi.mocked(canRegisterGithubApp).mockReturnValue(false);
    vi.mocked(isGithubAppConfigured).mockReturnValue(true);
    expect((await ask()).data).toEqual({ configured: true, canRegister: false, appUrl: "https://okrs.example.com" });
  });
});

describe("POST /app/manifest", () => {
  it("hands the browser the form for GitHub, with a state tied to this person, workspace and browser", async () => {
    const before = Date.now();
    const { session, action, state, manifest } = await started();
    expect(`${action.origin}${action.pathname}`).toBe("https://github.com/settings/apps/new");

    const decoded = verifySignedState(state)!;
    expect(decoded).toMatchObject({
      kind: "github_app_manifest",
      workspaceId: "ws-1",
      userId: "user-1",
      returnTo: "/integrations",
    });
    expect(decoded.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(session.githubAppManifestNonce).toBe(decoded.nonce);
    expect(decoded.ts).toBeGreaterThanOrEqual(before);

    expect(manifest.name).toMatch(/Acme Rockets [0-9a-f]{4}$/);
    expect(manifest.redirect_url).toBe("https://okrs.example.com/api/integrations/github/manifest/callback");
    expect(manifest.setup_url).toBe("https://okrs.example.com/api/integrations/github/callback");
  });

  it("puts the app under an organization when one is named", async () => {
    const { action } = await started({ organization: " my-org " });
    expect(action.pathname).toBe("/organizations/my-org/settings/apps/new");
  });

  it.each([
    ["/onboarding/goals", "/onboarding/goals"],
    ["/onboarding", "/onboarding"],
    ["https://evil.example", "/integrations"],
    ["//evil.example", "/integrations"],
  ])("comes back to a page on its own list only (%s)", async (asked, honoured) => {
    const { state } = await started({ returnTo: asked });
    expect(verifySignedState(state)!.returnTo).toBe(honoured);
  });

  it.each(["my org", "a/b", "../settings", "-lead", "trail-", "two--hyphens", "a".repeat(40), ""])(
    "refuses an organization name GitHub would not have (%j)",
    async (organization) => {
      const session: Session = { userId: "user-1" };
      const res = makeRes();
      await start(makeReq({ body: { organization }, session }), res as Response);
      expect(res.code).toBe(400);
      expect(res.body.success).toBe(false);
      expect(session.githubAppManifestNonce).toBeUndefined();
    },
  );

  it.each([
    ["an editor", () => ({ workspaceRole: "editor" })],
    ["a viewer", () => ({ workspaceRole: "viewer" })],
    ["another workspace", () => (vi.mocked(isInstallWorkspace).mockResolvedValue(false), {})],
    ["a server that cannot take an app", () => (vi.mocked(canRegisterGithubApp).mockReturnValue(false), {})],
  ])("refuses %s, and starts nothing", async (_who, arrange) => {
    const session: Session = { userId: "user-1" };
    const res = makeRes();
    await start(makeReq({ ...arrange(), session }), res as Response);
    expect(res.code).toBe(403);
    expect(res.body.data).toBeUndefined();
    expect(session.githubAppManifestNonce).toBeUndefined();
  });

  // GitHub sends the browser back with its session cookie and no token. With
  // no session for this person the app would be made on GitHub and its code
  // refused here.
  it.each([
    ["no session", undefined],
    ["a session that carries nobody", {}],
    ["a session that carries someone else", { userId: "user-2" }],
  ])("refuses a browser with %s, before GitHub is asked for anything", async (_what, session) => {
    const res = makeRes();
    await start(makeReq({ session }), res as Response);
    expect(res.code).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: "session_required" });
    expect((session as Session | undefined)?.githubAppManifestNonce).toBeUndefined();
  });
});

describe("GET /manifest/callback", () => {
  it("keeps the app's credentials, records who registered it, and goes on to the install", async () => {
    const { session, state } = await started({ returnTo: "/onboarding/goals" });
    const to = await comeBack(session, { code: "code-from-github_1", state });

    expect(convertManifestCode).toHaveBeenCalledWith("code-from-github_1");
    expect(storeGithubApp).toHaveBeenCalledWith(APP);
    expect(createAuditLog).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "user-1",
      action: "github_app_registered",
      entityType: "integration",
      metadata: { appId: "123456", slug: "execution-so-acme-1a2b" },
    });
    // Asked afresh who this is, not read from the state.
    expect(getWorkspaceMember).toHaveBeenCalledWith("ws-1", "user-1");

    // The second half: the install, with a state the install callback takes.
    const installState = vi.mocked(buildInstallUrl).mock.calls[0][0];
    expect(to).toBe(`https://github.com/apps/test/installations/new?state=${installState}`);
    const decoded = verifySignedState(installState)!;
    expect(decoded).toMatchObject({ workspaceId: "ws-1", userId: "user-1", returnTo: "/onboarding/goals" });
    expect(decoded).not.toHaveProperty("kind");
    expect(session.githubAppManifestNonce).toBeUndefined();
  });

  it("takes a state once: the same address a second time buys nothing", async () => {
    const { session, state } = await started();
    await comeBack(session, { code: "code-1", state });
    expect(await comeBack(session, { code: "code-1", state })).toBe(`/integrations${REFUSED}`);
    expect(convertManifestCode).toHaveBeenCalledTimes(1);
    expect(storeGithubApp).toHaveBeenCalledTimes(1);
  });

  it("refuses a state another browser started", async () => {
    const { state } = await started();
    expect(await comeBack({ userId: "user-1" }, { code: "code-1", state })).toBe(`/integrations${REFUSED}`);
    expect(await comeBack(undefined, { code: "code-1", state })).toBe(`/integrations${REFUSED}`);
    expect(convertManifestCode).not.toHaveBeenCalled();
  });

  const signed = (over: Record<string, unknown> = {}) =>
    createSignedState({
      kind: "github_app_manifest",
      workspaceId: "ws-1",
      userId: "user-1",
      returnTo: "/onboarding/goals",
      nonce: "n-1",
      ts: Date.now(),
      ...over,
    });
  const holding = (): Session => ({ userId: "user-1", githubAppManifestNonce: "n-1" });

  it("takes a state it signed, as a control for the refusals below", async () => {
    expect(await comeBack(holding(), { code: "code-1", state: signed() })).toMatch(/^https:\/\/github\.com\/apps\/test/);
  });

  it.each([
    ["an install state, which has no kind", () => signed({ kind: undefined })],
    ["a state of another kind", () => signed({ kind: "something_else" })],
    ["a state signed for someone else", () => signed({ userId: "user-2" })],
    ["a state with no workspace", () => signed({ workspaceId: undefined })],
    ["a state older than the hour GitHub gives", () => signed({ ts: Date.now() - 61 * 60 * 1000 })],
    ["a state with no time on it", () => signed({ ts: undefined })],
    ["a state with another nonce", () => signed({ nonce: "n-2" })],
    ["a state that was altered", () => signed().replace(/.$/, (last) => (last === "0" ? "1" : "0"))],
    ["no state", () => undefined],
    ["a state sent twice in the address", () => [signed(), signed()]],
  ])("refuses %s, and the nonce is spent all the same", async (_what, state) => {
    const session = holding();
    expect(await comeBack(session, { code: "code-1", state: state() })).toBe(`/integrations${REFUSED}`);
    expect(convertManifestCode).not.toHaveBeenCalled();
    expect(storeGithubApp).not.toHaveBeenCalled();
    expect(session.githubAppManifestNonce).toBeUndefined();
  });

  // The state is signed, and the page it names is checked all the same.
  it("comes back to a page on its own list only, whatever the state names", async () => {
    const elsewhere = () => signed({ returnTo: "https://evil.example" });
    expect(await comeBack(holding(), { code: "", state: elsewhere() })).toBe(`/integrations${REFUSED}`);
    await comeBack(holding(), { code: "code-1", state: elsewhere() });
    expect(verifySignedState(vi.mocked(buildInstallUrl).mock.calls[0][0])!.returnTo).toBe("/integrations");
  });

  // Nothing on either side is not a match.
  it("refuses a state with no nonce, sent to a browser that holds none", async () => {
    expect(await comeBack({ userId: "user-1" }, { code: "code-1", state: signed({ nonce: undefined }) })).toBe(
      `/integrations${REFUSED}`,
    );
    expect(convertManifestCode).not.toHaveBeenCalled();
  });

  it.each([
    ["no code", undefined],
    ["an empty code", ""],
    ["a code that is not one", "../../x?y=1"],
    ["a code sent twice in the address", ["a", "b"]],
    ["a code far too long", "a".repeat(201)],
  ])("refuses %s and asks GitHub nothing", async (_what, code) => {
    expect(await comeBack(holding(), { code, state: signed() })).toBe(`/onboarding/goals${REFUSED}`);
    expect(convertManifestCode).not.toHaveBeenCalled();
  });

  it.each([
    ["has been made an editor since", () => vi.mocked(getWorkspaceMember).mockResolvedValue({ role: "editor" } as any)],
    ["has left the workspace since", () => vi.mocked(getWorkspaceMember).mockResolvedValue(undefined)],
    ["is on a server that took an app in the meantime", () => vi.mocked(canRegisterGithubApp).mockReturnValue(false)],
    ["is in a workspace that is not the install's own", () => vi.mocked(isInstallWorkspace).mockResolvedValue(false)],
  ])("refuses someone who %s", async (_what, arrange) => {
    arrange();
    expect(await comeBack(holding(), { code: "code-1", state: signed() })).toBe(`/onboarding/goals${REFUSED}`);
    expect(convertManifestCode).not.toHaveBeenCalled();
    expect(storeGithubApp).not.toHaveBeenCalled();
  });

  it("says so when GitHub does not take the code, and keeps nothing", async () => {
    vi.mocked(convertManifestCode).mockRejectedValue(new Error("GitHub answered 404 to the manifest code"));
    expect(await comeBack(holding(), { code: "code-1", state: signed() })).toBe(`/onboarding/goals${REFUSED}`);
    expect(storeGithubApp).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
    expect(buildInstallUrl).not.toHaveBeenCalled();
  });

  it("says so when the credentials cannot be kept, and does not go on to an install", async () => {
    vi.mocked(storeGithubApp).mockImplementation(() => {
      throw new Error("EACCES");
    });
    expect(await comeBack(holding(), { code: "code-1", state: signed() })).toBe(`/onboarding/goals${REFUSED}`);
    expect(createAuditLog).not.toHaveBeenCalled();
    expect(buildInstallUrl).not.toHaveBeenCalled();
  });

  it("goes on to the install even when the audit row does not land", async () => {
    vi.mocked(createAuditLog).mockRejectedValue(new Error("db down"));
    expect(await comeBack(holding(), { code: "code-1", state: signed() })).toMatch(/^https:\/\/github\.com\/apps\/test/);
    expect(storeGithubApp).toHaveBeenCalledWith(APP);
  });

  it("writes none of the app's secrets to the audit log", async () => {
    await comeBack(holding(), { code: "code-1", state: signed() });
    const row = JSON.stringify(vi.mocked(createAuditLog).mock.calls[0][0]);
    expect(row).not.toContain("PRIVATE KEY");
    expect(row).not.toContain(APP.GITHUB_APP_WEBHOOK_SECRET);
  });
});
