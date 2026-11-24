/**
 * The GitHub App setup callback rescans the workspace once the installation is
 * bound, so its issues are read now, not at the next 01:00 UTC run. The rescan
 * is fire and forget: it never changes the redirect.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.SESSION_SECRET = "test-secret-for-rescan";
  process.env.JWT_SECRET ||= "test-jwt-secret";
});

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { id: "user-1" }; next(); },
  requireWorkspace: (req: any, _res: any, next: any) => { req.workspaceId = "ws-1"; next(); },
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../lib/billing/tier-guard", () => ({
  requireFeature: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../lib/integrations/github-app/client", () => ({
  isGithubAppConfigured: vi.fn(() => true),
  buildInstallUrl: vi.fn(),
  listInstallationRepos: vi.fn(),
  listRepoBranches: vi.fn(),
  getAppOctokit: vi.fn(async () => ({
    request: vi.fn(async () => ({ data: { account: { login: "acme", type: "Organization" }, id: 42 } })),
  })),
}));
const storage = vi.hoisted(() => ({
  upsertGithubInstallation: vi.fn(),
  // The installer is still a member of the workspace the state names.
  getWorkspaceMember: vi.fn(async () => ({ role: "admin" })),
}));
vi.mock("../storage", () => storage);
vi.mock("../db", () => ({ db: { select: vi.fn(), transaction: vi.fn() } }));

// The real rescanWorkspace (spied), the detector pass mocked.
const rerun = vi.hoisted(() => ({ runDetectorPass: vi.fn(async (_ws: string, _now: Date): Promise<{ raised: number }> => ({ raised: 0 })) }));
vi.mock("../lib/onboarding/detectors/rerun", () => rerun);
const rescan = vi.hoisted(() => ({ spy: vi.fn() }));
vi.mock("../lib/signals/ingest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/signals/ingest")>();
  rescan.spy.mockImplementation(actual.rescanWorkspace);
  return { ...actual, rescanWorkspace: rescan.spy };
});

import { createSignedState } from "../lib/oauth-state";
import { githubCallbackRouter } from "./github-app";

function callbackHandler() {
  const layer = (githubCallbackRouter as any).stack.find((l: any) => l.route?.path === "/callback");
  return layer.route.stack.at(-1).handle as (req: Request, res: Response) => Promise<void>;
}
function call() {
  const state = createSignedState({ workspaceId: "ws-1", userId: "user-1", returnTo: "/integrations", ts: Date.now() });
  const res: any = { redirect: vi.fn() };
  const req = { query: { installation_id: "42", setup_action: "install", state }, user: { id: "user-1" } } as unknown as Request;
  return callbackHandler()(req, res).then(() => res.redirect.mock.calls[0]?.[0] as string);
}

describe("GitHub App setup callback rescan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "false");
    storage.upsertGithubInstallation.mockResolvedValue({ id: "gi-1", workspaceId: "ws-1", installationId: "42" });
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("runs the detector pass once for the workspace, after the bind", async () => {
    expect(await call()).toBe("/integrations?github=installed&action=install");

    await vi.waitFor(() => expect(rerun.runDetectorPass).toHaveBeenCalledWith("ws-1", expect.any(Date)));
    expect(rerun.runDetectorPass).toHaveBeenCalledTimes(1);
    expect(storage.upsertGithubInstallation.mock.invocationCallOrder[0]).toBeLessThan(rescan.spy.mock.invocationCallOrder[0]);
  });

  it("a rejecting detector pass leaves the redirect unchanged", async () => {
    rerun.runDetectorPass.mockRejectedValueOnce(new Error("pass down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await call()).toBe("/integrations?github=installed&action=install");

    await vi.waitFor(() => expect(errors).toHaveBeenCalledWith(expect.stringContaining("detector pass failed"), expect.any(Error)));
    errors.mockRestore();
  });

  it("a detector pass that never settles does not hold the redirect", async () => {
    rerun.runDetectorPass.mockImplementationOnce(() => new Promise(() => {}));

    expect(await call()).toBe("/integrations?github=installed&action=install");
  });

  it("a refused bind does not rescan", async () => {
    storage.upsertGithubInstallation.mockResolvedValueOnce(undefined);

    expect(await call()).toBe("/integrations?github=error&reason=installation_already_linked");

    expect(rescan.spy).not.toHaveBeenCalled();
  });
});
