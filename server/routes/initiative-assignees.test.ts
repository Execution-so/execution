/**
 * Handler-level tests for server/routes/initiative-assignees.ts, focused on
 * the DELETE /:initiativeId/assignees/:userId permission gate.
 *
 * Follows the canonical pattern from initiative-dependencies.test.ts:
 *  - vi.mock("../db") with a chainable builder
 *  - vi.mock("../middleware/auth") stubs
 *  - vi.mock("../lib/initiatives/assignees") for the CRUD helpers
 *  - vi.mock("../lib/initiatives/can-edit") to control the permission gate
 *  - vi.mock("../storage") for createAuditLog
 *  - Direct handler-stack invocation via runHandlerStack()
 *
 * Backlog: a user assigned to an initiative, then moved off the team, must
 * still be able to remove themselves even without canEditInitiative. Removing
 * someone else without canEditInitiative must still 403.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

// ---------------------------------------------------------------------------
// DB mock , supports select().from().where() returning a configurable list
// ---------------------------------------------------------------------------
vi.mock("../db", () => {
  const selectWhere = vi.fn().mockResolvedValue([{ id: "init1" }]);
  const selectFrom = vi.fn().mockReturnValue({ where: selectWhere });
  const select = vi.fn().mockReturnValue({ from: selectFrom });

  return {
    db: { select },
    __mocks__: { select, selectFrom, selectWhere },
  };
});

// ---------------------------------------------------------------------------
// Auth middleware stubs , requester is "u1" throughout
// ---------------------------------------------------------------------------
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u1", fullName: "User One", email: "u1@example.com" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.params?.workspaceId ?? "ws1";
    req.workspaceRole = "editor";
    next();
  },
}));

// ---------------------------------------------------------------------------
// Assignees CRUD helpers mock
// ---------------------------------------------------------------------------
vi.mock("../lib/initiatives/assignees", () => ({
  addInitiativeAssignees: vi.fn(async (_id: string, userIds: string[]) => userIds),
  removeInitiativeAssignees: vi.fn().mockResolvedValue(undefined),
  getInitiativeAssignees: vi.fn().mockResolvedValue([]),
}));

// ---------------------------------------------------------------------------
// canEditInitiative mock , default: denied (non-editor / off-team scenario)
// ---------------------------------------------------------------------------
vi.mock("../lib/initiatives/can-edit", () => ({
  canEditInitiative: vi.fn().mockResolvedValue(false),
}));

vi.mock("../lib/notifications/assignment", () => ({
  notifyInitiativeAssigned: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/workspace/validate-members", () => ({
  findNonWorkspaceMembers: vi.fn().mockResolvedValue([]),
}));

vi.mock("../storage", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));

// ---------------------------------------------------------------------------
// Import the router + mocked modules for assertion / control
// ---------------------------------------------------------------------------
import initiativeAssigneesRouter from "./initiative-assignees";
import * as assigneesModule from "../lib/initiatives/assignees";
import * as canEditModule from "../lib/initiatives/can-edit";

const removeMock = assigneesModule.removeInitiativeAssignees as ReturnType<typeof vi.fn>;
const canEditMock = canEditModule.canEditInitiative as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function findHandlers(method: "get" | "post" | "delete", path: string) {
  const stack = (initiativeAssigneesRouter as any).stack as any[];
  for (const layer of stack) {
    const routePath: string | undefined = layer.route?.path;
    const methods: Record<string, boolean> | undefined = layer.route?.methods;
    if (routePath === path && methods?.[method]) {
      return layer.route.stack.map((s: any) => s.handle) as Array<
        (req: any, res: any, next: any) => any
      >;
    }
  }
  throw new Error(`${method.toUpperCase()} ${path} handler not found`);
}

async function runHandlerStack(
  handlers: Array<(req: any, res: any, next: any) => any>,
  req: Partial<Request>,
  res: Partial<Response>,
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
      if (result && typeof result.then === "function") {
        result.then(
          () => { if (!nextCalled) resolve(); },
          (e: any) => { nextErr = e; resolve(); },
        );
      } else if (!nextCalled) {
        resolve();
      }
    });
    if (nextErr) throw nextErr;
    if (!nextCalled) return;
  }
}

function makeRes() {
  const status = vi.fn().mockReturnThis();
  const json = vi.fn();
  return { status, json } as any;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("DELETE /:initiativeId/assignees/:userId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canEditMock.mockResolvedValue(false);
    removeMock.mockResolvedValue(undefined);
  });

  it("a non-editor (e.g. moved off the team) can remove their OWN assignee row", async () => {
    const handlers = findHandlers("delete", "/:initiativeId/assignees/:userId");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "init1", userId: "u1" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(canEditMock).not.toHaveBeenCalled();
    expect(removeMock).toHaveBeenCalledWith("init1", ["u1"]);
    expect(res.status).not.toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true }),
    );
  });

  it("a non-editor removing someone else's row still gets 403", async () => {
    const handlers = findHandlers("delete", "/:initiativeId/assignees/:userId");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "init1", userId: "someone-else" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(canEditMock).toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("an editor can remove someone else's row (unchanged path)", async () => {
    canEditMock.mockResolvedValue(true);
    const handlers = findHandlers("delete", "/:initiativeId/assignees/:userId");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "init1", userId: "someone-else" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(canEditMock).toHaveBeenCalled();
    expect(removeMock).toHaveBeenCalledWith("init1", ["someone-else"]);
    expect(res.status).not.toHaveBeenCalledWith(403);
  });
});
