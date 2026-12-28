import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response } from "express";

// D5 regression contract (spec docs/superpowers/specs/2026-12-04-trial-end-lock-design.md):
// every workspace route passes requireWorkspace, so what it did before the lock must not move.
const memberLookup = vi.fn();
const recoverMissedTrialSpy = vi.fn(async () => false);
vi.mock("../storage", () => ({
  getUser: vi.fn(),
  getWorkspaceMemberWithTrial: (...args: unknown[]) => memberLookup(...args),
  getTeam: vi.fn(),
  getUserTeamRole: vi.fn(),
}));
vi.mock("../lib/billing/trial-manager", async (orig) => ({
  ...(await orig<typeof import("../lib/billing/trial-manager")>()),
  recoverMissedTrial: (...args: unknown[]) => recoverMissedTrialSpy(...args),
}));

import { requireWorkspace } from "./auth";

const PAST = new Date(Date.now() - 86_400_000);
const FUTURE = new Date(Date.now() + 86_400_000);
const OPEN = { subscriptionTier: "pro", trialEndsAt: FUTURE, trialConverted: false };
const LOCKED = { subscriptionTier: "pro", trialEndsAt: PAST, trialConverted: false };

function call(method: string, url: string, opts: { member?: object | null; workspaceId?: string | null } = {}) {
  const { member = { member: { role: "admin" }, ...OPEN }, workspaceId = "ws1" } = opts;
  memberLookup.mockResolvedValue(member ?? undefined);
  const req = {
    method,
    originalUrl: url,
    params: workspaceId ? { workspaceId } : {},
    headers: {},
    user: { id: "u1" },
  } as unknown as Request;
  let status = 200;
  let body: any;
  const res = {
    status(s: number) { status = s; return this; },
    json(b: unknown) { body = b; return this; },
  } as unknown as Response;
  const next = vi.fn();
  return requireWorkspace(req, res, next).then(() => ({ status: next.mock.calls.length ? "next" : status, body, req }));
}

beforeEach(() => {
  memberLookup.mockReset();
  recoverMissedTrialSpy.mockReset();
  recoverMissedTrialSpy.mockResolvedValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("requireWorkspace, preserved behavior (D5)", () => {
  // protects=an unlocked workspace answers exactly as before; fails_when=the lock check runs for open workspaces.
  it.each(["GET", "POST", "PATCH", "DELETE"])("unlocked Cloud %s passes with workspace and role set", async (method) => {
    const r = await call(method, "/api/workspaces/ws1/plans");
    expect(r.status).toBe("next");
    expect(r.req.workspaceId).toBe("ws1");
    expect(r.req.workspaceRole).toBe("admin");
  });

  it.each(["GET", "POST"])("self-hosted %s passes even with tier free and a past trial date", async (method) => {
    vi.stubEnv("SELF_HOSTED", "true");
    const r = await call(method, "/api/workspaces/ws1/plans", {
      member: { member: { role: "editor" }, subscriptionTier: "free", trialEndsAt: PAST, trialConverted: false },
    });
    expect(r.status).toBe("next");
  });

  // protects=a non-member never learns a workspace is locked; fails_when=the lock check moves above membership.
  it("a non-member of a locked workspace gets 403, not 402", async () => {
    const r = await call("POST", "/api/workspaces/ws1/plans", { member: null });
    expect(r.status).toBe(403);
  });

  it("a missing workspace id is still 400", async () => {
    const r = await call("POST", "/api/plans", { workspaceId: null });
    expect(r.status).toBe(400);
  });

  // protects=one query per request; fails_when=the lock adds a second workspace read.
  it("reads member and trial in one lookup", async () => {
    await call("POST", "/api/workspaces/ws1/plans", { member: { member: { role: "owner" }, ...LOCKED } });
    expect(memberLookup).toHaveBeenCalledTimes(1);
    expect(memberLookup).toHaveBeenCalledWith("ws1", "u1");
  });
});

describe("requireWorkspace, locked workspace", () => {
  const locked = { member: { member: { role: "admin" }, ...LOCKED } };

  it.each(["POST", "PATCH", "PUT", "DELETE"])("%s on a workspace route is 402 TRIAL_ENDED in the envelope", async (method) => {
    const r = await call(method, "/api/workspaces/ws1/plans/p1", locked);
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ success: false, code: "TRIAL_ENDED" });
    expect(typeof r.body.error).toBe("string");
  });

  it.each(["GET", "HEAD", "OPTIONS"])("%s passes (reads stay open)", async (method) => {
    expect((await call(method, "/api/workspaces/ws1/decisions", locked)).status).toBe("next");
  });

  it.each([
    ["POST", "/api/workspaces/ws1/billing/upgrade-request"],
    ["POST", "/api/workspaces/ws1/billing/subscribe"],
    ["POST", "/api/workspaces/ws1/billing/portal"],
    ["DELETE", "/api/workspaces/ws1/members/u2"],
    ["DELETE", "/api/workspaces/ws1/agents/a1"],
    ["DELETE", "/api/workspaces/ws1/api-keys/k1"],
    ["DELETE", "/api/workspaces/ws1/integrations/i1"],
    ["DELETE", "/api/workspaces/ws1/pace-memory/m1"],
    ["POST", "/api/workspaces/ws1/pace-memory/m1/forget"],
    ["DELETE", "/api/workspaces/ws1/roadmaps/r1/share"],
    ["POST", "/api/workspaces/ws1/roadmaps/workspace/review"],
    ["DELETE", "/api/workspaces/ws1/github/pull-requests/shares/s1"],
    ["DELETE", "/api/admin/workspace/ws1"],
    ["POST", "/api/workspaces/ws1/billing/upgrade-request?x=1"],
  ])("allowlist: %s %s passes", async (method, url) => {
    expect((await call(method, url, locked)).status).toBe("next");
  });

  it.each([
    ["DELETE", "/api/workspaces/ws1/billing/upgrade-request"],
    ["POST", "/api/workspaces/ws1/members/u2"],
    ["POST", "/api/workspaces/ws1/billing/upgrade-request/extra"],
    ["POST", "/api/workspaces/ws1/api-keys/k1"],
    ["DELETE", "/api/workspaces/ws1/integrations/i1/sync"],
    ["PATCH", "/api/admin/workspace/ws1"],
    ["POST", "/api/workspaces/ws1/pace-memory/m1"],
    ["POST", "/api/workspaces/ws1/roadmaps/workspace/planning"],
    ["POST", "/api/workspaces/ws1/roadmaps/workspace/review/save"],
    ["POST", "/api/workspaces/ws1/plans/p/key-results/g/checkins"],
  ])("near misses stay refused: %s %s", async (method, url) => {
    expect((await call(method, url, locked)).status).toBe(402);
  });

  it("a Cloud workspace on free is locked too when recovery does not apply", async () => {
    const r = await call("POST", "/api/workspaces/ws1/plans", {
      member: { member: { role: "owner" }, subscriptionTier: "free", trialEndsAt: null, trialConverted: false },
    });
    expect(recoverMissedTrialSpy).toHaveBeenCalledTimes(1);
    expect(r.status).toBe(402);
  });

  it("unlocks a Cloud workspace on free when recoverMissedTrial starts the missed trial for its owner", async () => {
    recoverMissedTrialSpy.mockResolvedValueOnce(true);
    const r = await call("POST", "/api/workspaces/ws1/plans", {
      member: { member: { role: "owner" }, subscriptionTier: "free", trialEndsAt: null, trialConverted: false },
    });
    expect(recoverMissedTrialSpy).toHaveBeenCalledTimes(1);
    expect(r.status).toBe("next");
  });

  it("does not run trial recovery for non-owner callers", async () => {
    const r = await call("POST", "/api/workspaces/ws1/plans", {
      member: { member: { role: "editor" }, subscriptionTier: "free", trialEndsAt: null, trialConverted: false },
    });
    expect(recoverMissedTrialSpy).not.toHaveBeenCalled();
    expect(r.status).toBe(402);
  });
});
