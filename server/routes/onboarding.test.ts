/**
 * Route-level integration tests for /api/onboarding/draft/* (Phase 2).
 *
 * Mocks middleware + storage at module-load time, then invokes each handler
 * directly with mock req/res. Same pattern as pulse.authz.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// server/lib/auth (loaded by the real middleware below) reads JWT_SECRET at load.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

// The caller's workspace role. The real requireOwner reads it.
const caller = vi.hoisted(() => ({ role: "owner" as "owner" | "admin" | "editor" | "viewer" }));

vi.mock("../middleware/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../middleware/auth")>()),
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", email: "u@test.com", fullName: "U", isSystemAdmin: false };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = (req.headers["x-workspace-id"] as string) ?? "ws-1";
    req.workspaceRole = caller.role;
    next();
  },
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

const storageMocks = vi.hoisted(() => ({
  findPulseConversation: vi.fn(),
  getPulseMessages: vi.fn(),
  getDraftOnboardingPlanForWorkspace: vi.fn(),
  deleteOnboardingDraftPlan: vi.fn(),
  createAuditLog: vi.fn(),
  getPlan: vi.fn(),
}));

vi.mock("../storage", () => storageMocks);

const dbMocks = vi.hoisted(() => ({
  transaction: vi.fn(),
}));

vi.mock("../db", () => ({
  db: dbMocks,
  pool: {} as any,
}));
// The commit transaction lives in lib/onboarding/commit-draft.ts, which imports
// "../../db". That string is not a db-stub alias key (vitest.config.ts), so it
// reaches the real server/db.ts: mock that module too.
vi.mock("../../server/db", () => ({
  db: dbMocks,
  pool: {} as any,
}));

// Import AFTER the mocks are wired
import onboardingRouter from "./onboarding";

// Mock res helper — captures status + json so tests can assert on them.
function makeRes() {
  const json = vi.fn();
  const status = vi.fn().mockReturnThis();
  return { json, status, _status: 200, _json: undefined as any } as any;
}

// MIRROR the canonical pattern from runHandlerStack in server/routes/pulse.authz.test.ts.
// Critical detail: runHandlerStack tracks nextCalled — if a middleware sends
// a response without calling next() (e.g. requireAuth's 401 path), the loop
// stops cleanly instead of hanging.
function findHandlers(method: "get" | "post", path: string): Array<(req: any, res: any, next: any) => any> {
  const stack = (onboardingRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === path && layer.route.methods?.[method]) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error(`${method.toUpperCase()} ${path} handler not found in router stack`);
}

async function runHandlerStack(
  handlers: Array<(req: any, res: any, next: any) => any>,
  req: any,
  res: any,
) {
  for (const handler of handlers) {
    let nextCalled = false;
    let nextErr: any = null;
    await new Promise<void>((resolve) => {
      const next = (err?: any) => {
        nextCalled = true;
        nextErr = err;
        resolve();
      };
      const result = handler(req, res, next);
      if (result && typeof (result as any).then === "function") {
        (result as Promise<unknown>).then(
          () => { if (!nextCalled) resolve(); },
          (e: any) => { nextErr = e; resolve(); },
        );
      } else if (!nextCalled) {
        resolve();
      }
    });
    if (nextErr) throw nextErr;
    if (!nextCalled) return; // middleware ended the response (e.g. 4xx)
  }
}

// Helper to capture status + json off the mock res after dispatch.
function snapshotRes(res: any): { status: number; json: any } {
  // status was set via res.status(N), captured by the mock's calls.
  const lastStatusCall = res.status.mock.calls[res.status.mock.calls.length - 1];
  const status = lastStatusCall ? lastStatusCall[0] : 200;
  const lastJsonCall = res.json.mock.calls[res.json.mock.calls.length - 1];
  const json = lastJsonCall ? lastJsonCall[0] : undefined;
  return { status, json };
}

// The creator writes are the owner's alone: anyone else could replace the
// owner's draft or lead an existing team through them.
describe("quick start and sample data refuse everyone but the owner", () => {
  beforeEach(() => {
    Object.values(storageMocks).forEach((fn) => fn.mockReset());
  });

  it.each([
    ["post", "/quick-start"],
    ["post", "/sample-data"],
  ] as const)("%s %s answers 403 to an admin, an editor and a viewer", async (method, path) => {
    for (const role of ["admin", "editor", "viewer"] as const) {
      caller.role = role;
      const res = makeRes();
      await runHandlerStack(findHandlers(method, path), { headers: { "x-workspace-id": "ws-1" }, body: {} }, res);
      expect(snapshotRes(res).status, role).toBe(403);
    }
    caller.role = "owner";
    expect(storageMocks.createAuditLog).not.toHaveBeenCalled();
  });
});

describe("GET /api/onboarding/draft", () => {
  beforeEach(() => {
    Object.values(storageMocks).forEach((fn) => fn.mockReset());
    dbMocks.transaction.mockReset();
  });

  it("resumes only the caller's interview and restores the matching rationale without private metadata", async () => {
    storageMocks.getDraftOnboardingPlanForWorkspace.mockResolvedValue({ planId: "plan", insight: "", objectives: [] });
    storageMocks.findPulseConversation.mockResolvedValue({ id: "conversation" });
    storageMocks.getPulseMessages.mockResolvedValue([
      { role: "assistant", content: "Draft", metadata: { review: { planId: "plan", insight: "Evidence", objectives: [] } } },
      { role: "assistant", content: "Next", metadata: { onboardingState: { headcount: 24 } } },
      { role: "user", content: "24 people", metadata: { website: "private excerpt" } },
    ]);
    const res = makeRes();
    await runHandlerStack(findHandlers("get", "/draft"), { headers: {}, query: { resume: "1" } }, res);
    const data = snapshotRes(res).json.data;
    expect(storageMocks.findPulseConversation).toHaveBeenCalledWith("ws-1", "user-1", "onboarding");
    expect(data.resume.extractedState.headcount).toBe(24);
    expect(data.resume.messages[0].content).toBe("24 people");
    expect(JSON.stringify(data)).not.toContain("private excerpt");
    expect(data.draft.insight).toBe("Evidence");
  });

  it("returns the draft when one exists", async () => {
    storageMocks.getDraftOnboardingPlanForWorkspace.mockResolvedValueOnce({
      planId: "plan-1",
      planName: "12-Month Strategy",
      timePeriodStart: "2026-05-10",
      timePeriodEnd: "2027-05-10",
      createdAt: "2026-05-10T12:00:00Z",
      focusArea: "Retention",
      insight: "",
      objectives: [{ id: "o1", title: "Obj 1", description: "", orderIndex: 0, keyResults: [] }],
      initiatives: [],
    });

    const handlers = findHandlers("get", "/draft");
    const req: any = { headers: { "x-workspace-id": "ws-1" } };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    // GET /draft does not call res.status() on the happy path — it just calls
    // res.json(). Status defaults to 200 if no status was set (Express default).
    expect(out.json.success).toBe(true);
    expect(out.json.data.draft).not.toBeNull();
    expect(out.json.data.draft.planId).toBe("plan-1");
    expect(storageMocks.getDraftOnboardingPlanForWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("returns { draft: null } when no draft exists", async () => {
    storageMocks.getDraftOnboardingPlanForWorkspace.mockResolvedValueOnce(null);

    const handlers = findHandlers("get", "/draft");
    const req: any = { headers: { "x-workspace-id": "ws-1" } };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.json).toEqual({ success: true, data: { draft: null } });
  });
});

describe("POST /api/onboarding/draft/commit", () => {
  beforeEach(() => {
    Object.values(storageMocks).forEach((fn) => fn.mockReset());
    dbMocks.transaction.mockReset();
  });

  it("transactionally flips plan status, workspace.onboardingCompleted, and conversation.phase", async () => {
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-1",
      status: "draft",
      name: "12-Month Strategy",
    });

    const tx = {
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue({ rowCount: 1 }),
        }),
      }),
    };
    dbMocks.transaction.mockImplementation(async (fn: any) => {
      await fn(tx);
      return { committed: true };
    });

    const handlers = findHandlers("post", "/draft/commit");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.json.success).toBe(true);
    expect(out.json.planId).toBe("plan-1");
    expect(dbMocks.transaction).toHaveBeenCalledOnce();
    // Exactly 3 update calls inside the transaction (plan, workspace, conversation)
    expect(tx.update).toHaveBeenCalledTimes(3);
    expect(storageMocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "onboarding_draft_committed",
        entityType: "plan",
        entityId: "plan-1",
      }),
    );
  });

  it("returns 409 if plan is not in draft status", async () => {
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-1",
      status: "active",
      name: "12-Month Strategy",
    });

    const handlers = findHandlers("post", "/draft/commit");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(409);
    expect(dbMocks.transaction).not.toHaveBeenCalled();
  });

  it("returns 404 when the plan does not exist", async () => {
    storageMocks.getPlan.mockResolvedValueOnce(undefined);

    const handlers = findHandlers("post", "/draft/commit");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "missing-plan" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(404);
  });

  it("returns 404 when plan belongs to a different workspace (cross-tenancy guard)", async () => {
    // Eng review T1: pin the cross-workspace tenancy attack defense.
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-OTHER",
      status: "draft",
      name: "12-Month Strategy",
    });

    const handlers = findHandlers("post", "/draft/commit");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(404);
    expect(dbMocks.transaction).not.toHaveBeenCalled();
  });

  it("rolls back when the transaction throws", async () => {
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-1",
      status: "draft",
      name: "12-Month Strategy",
    });

    dbMocks.transaction.mockImplementation(async () => {
      throw new Error("workspace update failed");
    });

    const handlers = findHandlers("post", "/draft/commit");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(500);
    // Audit log must NOT have been written when the transaction failed.
    expect(storageMocks.createAuditLog).not.toHaveBeenCalled();
  });
});

describe("POST /api/onboarding/draft/discard", () => {
  beforeEach(() => {
    Object.values(storageMocks).forEach((fn) => fn.mockReset());
    dbMocks.transaction.mockReset();
  });

  it("calls deleteOnboardingDraftPlan and audit log for a draft plan", async () => {
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-1",
      status: "draft",
      name: "12-Month Strategy",
    });
    storageMocks.deleteOnboardingDraftPlan.mockResolvedValueOnce(undefined);

    const handlers = findHandlers("post", "/draft/discard");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.json.success).toBe(true);
    expect(storageMocks.deleteOnboardingDraftPlan).toHaveBeenCalledWith("plan-1");
    expect(storageMocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "onboarding_draft_discarded",
        entityType: "plan",
        entityId: "plan-1",
      }),
    );
  });

  it("returns 409 if plan is not in draft status", async () => {
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-1",
      status: "active",
      name: "12-Month Strategy",
    });

    const handlers = findHandlers("post", "/draft/discard");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(409);
    expect(storageMocks.deleteOnboardingDraftPlan).not.toHaveBeenCalled();
  });

  it("returns 404 when plan does not exist", async () => {
    storageMocks.getPlan.mockResolvedValueOnce(undefined);

    const handlers = findHandlers("post", "/draft/discard");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "missing" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(404);
    expect(storageMocks.deleteOnboardingDraftPlan).not.toHaveBeenCalled();
  });

  it("returns 404 when plan belongs to a different workspace (cross-tenancy guard)", async () => {
    // Eng review T1: pin the cross-workspace tenancy attack defense.
    storageMocks.getPlan.mockResolvedValueOnce({
      id: "plan-1",
      workspaceId: "ws-OTHER",
      status: "draft",
      name: "12-Month Strategy",
    });

    const handlers = findHandlers("post", "/draft/discard");
    const req: any = {
      headers: { "x-workspace-id": "ws-1" },
      body: { workspaceId: "ws-1", planId: "plan-1" },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);
    const out = snapshotRes(res);

    expect(out.status).toBe(404);
    expect(storageMocks.deleteOnboardingDraftPlan).not.toHaveBeenCalled();
  });
});
