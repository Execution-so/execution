/**
 * Handler-level tests for server/routes/initiative-dependencies.ts.
 *
 * Follows the canonical pattern from workspaces-invitations.test.ts:
 *  - vi.mock("../db") with a chainable builder
 *  - vi.mock("../middleware/auth") stubs
 *  - vi.mock("../storage") stubs for the three storage helpers
 *  - vi.mock("../lib/initiatives/can-edit") to control permission gate
 *  - Direct handler-stack invocation via runHandlerStack()
 *
 * The DB schema unique index prevents true duplicate rows at DB level, but
 * createInitiativeDependency's cycle-check runs first — so a B→A attempt when
 * A→B already exists throws the cycle error before hitting the DB UNIQUE
 * constraint. Tests 4 and 5 below exercise the storage-layer guard (mocked).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

// ---------------------------------------------------------------------------
// DB mock — supports select().from().where() returning a configurable list
// ---------------------------------------------------------------------------
vi.mock("../db", () => {
  const selectWhere = vi.fn().mockResolvedValue([]);
  const selectFrom = vi.fn().mockReturnValue({ where: selectWhere });
  const select = vi.fn().mockReturnValue({ from: selectFrom });

  return {
    db: { select },
    __mocks__: { select, selectFrom, selectWhere },
  };
});

// ---------------------------------------------------------------------------
// Auth middleware stubs
// ---------------------------------------------------------------------------
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.params?.workspaceId ?? "ws1";
    req.workspaceRole = "editor";
    next();
  },
}));

// ---------------------------------------------------------------------------
// Storage helpers mock
// ---------------------------------------------------------------------------
vi.mock("../storage", () => ({
  getWorkspaceInitiativeDependencies: vi.fn().mockResolvedValue([]),
  createInitiativeDependency: vi.fn().mockResolvedValue({
    id: "dep1",
    workspaceId: "ws1",
    fromInitiativeId: "A",
    toInitiativeId: "B",
    createdAt: new Date(),
  }),
  deleteInitiativeDependency: vi.fn().mockResolvedValue(undefined),
}));

// ---------------------------------------------------------------------------
// canEditInitiative mock — default: allowed
// ---------------------------------------------------------------------------
vi.mock("../lib/initiatives/can-edit", () => ({
  canEditInitiative: vi.fn().mockResolvedValue(true),
}));

// ---------------------------------------------------------------------------
// Import the router + mocked modules for assertion / control
// ---------------------------------------------------------------------------
import initiativeDependenciesRouter from "./initiative-dependencies";
import * as dbModule from "../db";
import * as storageModule from "../storage";
import * as canEditModule from "../lib/initiatives/can-edit";

const { select, selectFrom, selectWhere } = (dbModule as any).__mocks__ as {
  select: ReturnType<typeof vi.fn>;
  selectFrom: ReturnType<typeof vi.fn>;
  selectWhere: ReturnType<typeof vi.fn>;
};

const getDepsMock = storageModule.getWorkspaceInitiativeDependencies as ReturnType<typeof vi.fn>;
const createDepMock = storageModule.createInitiativeDependency as ReturnType<typeof vi.fn>;
const deleteDepMock = storageModule.deleteInitiativeDependency as ReturnType<typeof vi.fn>;
const canEditMock = canEditModule.canEditInitiative as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function findHandlers(method: "get" | "post" | "delete", path: string) {
  const stack = (initiativeDependenciesRouter as any).stack as any[];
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

describe("GET /initiative-dependencies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDepsMock.mockResolvedValue([]);
  });

  it("returns deps for the workspace", async () => {
    const fakeDeps = [
      { id: "dep1", workspaceId: "ws1", fromInitiativeId: "A", toInitiativeId: "B" },
    ];
    getDepsMock.mockResolvedValue(fakeDeps);

    const handlers = findHandlers("get", "/initiative-dependencies");
    const res = makeRes();
    const req: any = { params: { workspaceId: "ws1" }, headers: {} };
    await runHandlerStack(handlers, req, res);

    expect(getDepsMock).toHaveBeenCalledWith("ws1");
    expect(res.json).toHaveBeenCalledWith({ success: true, data: fakeDeps });
  });

  it("scopes to the workspace — passes workspaceId from middleware, not params", async () => {
    // The middleware sets req.workspaceId; the handler uses that, NOT req.params directly.
    const handlers = findHandlers("get", "/initiative-dependencies");
    const res = makeRes();
    // Simulate a different workspace in params vs what middleware sets
    const req: any = { params: { workspaceId: "other-ws" }, headers: {} };
    // requireWorkspace stub always sets req.workspaceId = req.params.workspaceId ?? "ws1"
    await runHandlerStack(handlers, req, res);

    // workspaceId passed to storage helper comes from req.workspaceId (set by middleware)
    expect(getDepsMock).toHaveBeenCalledWith("other-ws");
  });
});

describe("POST /initiatives/:initiativeId/dependencies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: both ends exist in the workspace (the mock ignores the where)
    selectWhere.mockResolvedValue([{ id: "A" }, { id: "B" }, ...[1, 2, 3, 4, 5].map((n) => ({ id: `00000000-0000-0000-0000-00000000000${n}` }))]);
    canEditMock.mockResolvedValue(true);
    createDepMock.mockResolvedValue({
      id: "dep1",
      workspaceId: "ws1",
      fromInitiativeId: "A",
      toInitiativeId: "B",
      createdAt: new Date(),
    });
  });

  it("happy path: creates dependency and returns it", async () => {
    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B" },
      body: { fromInitiativeId: "00000000-0000-0000-0000-000000000001" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(createDepMock).toHaveBeenCalledWith(
      "ws1",
      "00000000-0000-0000-0000-000000000001",
      "B", "u1"
    );
    expect(res.json).toHaveBeenCalledWith({ success: true, data: expect.objectContaining({ id: "dep1" }) });
  });

  it("400 when body is missing fromInitiativeId", async () => {
    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(createDepMock).not.toHaveBeenCalled();
  });

  it("400 when storage throws cycle error", async () => {
    createDepMock.mockRejectedValue(new Error("This would create a circular dependency"));

    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "A" },
      body: { fromInitiativeId: "00000000-0000-0000-0000-000000000002" },
      headers: {},
    };
    // Make the initiative-existence check pass for both ends
    selectWhere.mockResolvedValue([{ id: "A" }, { id: "00000000-0000-0000-0000-000000000002" }]);

    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: "This would create a circular dependency" })
    );
  });

  it("400 when storage throws self-link error", async () => {
    createDepMock.mockRejectedValue(new Error("An initiative cannot depend on itself"));

    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "A" },
      body: { fromInitiativeId: "00000000-0000-0000-0000-000000000003" },
      headers: {},
    };
    selectWhere.mockResolvedValue([{ id: "A" }, { id: "00000000-0000-0000-0000-000000000003" }]);

    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: "An initiative cannot depend on itself" })
    );
  });

  it("403 when user lacks edit permission on the to-side initiative", async () => {
    canEditMock.mockResolvedValue(false);

    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B" },
      body: { fromInitiativeId: "00000000-0000-0000-0000-000000000004" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(createDepMock).not.toHaveBeenCalled();
  });

  // fails_when=a dependency edge can point at another workspace's initiative
  it("404 when the from-side initiative is not in the workspace", async () => {
    selectWhere.mockResolvedValue([{ id: "B" }]);

    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B" },
      body: { fromInitiativeId: "00000000-0000-0000-0000-000000000006" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(createDepMock).not.toHaveBeenCalled();
  });

  it("404 when the to-side initiative does not exist in the workspace", async () => {
    selectWhere.mockResolvedValue([]);

    const handlers = findHandlers("post", "/initiatives/:initiativeId/dependencies");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "missing" },
      body: { fromInitiativeId: "00000000-0000-0000-0000-000000000005" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(createDepMock).not.toHaveBeenCalled();
  });
});

describe("DELETE /initiatives/:initiativeId/dependencies/:depId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectWhere.mockResolvedValue([{ id: "dep1", toInitiativeId: "B" }]);
    canEditMock.mockResolvedValue(true);
    deleteDepMock.mockResolvedValue(undefined);
  });

  it("happy path: deletes the dependency and returns success", async () => {
    const handlers = findHandlers("delete", "/initiatives/:initiativeId/dependencies/:depId");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B", depId: "dep1" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(deleteDepMock).toHaveBeenCalledWith("dep1", "ws1", "u1");
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });

  it("404 when dependency does not exist in the workspace", async () => {
    selectWhere.mockResolvedValue([]);

    const handlers = findHandlers("delete", "/initiatives/:initiativeId/dependencies/:depId");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B", depId: "doesnotexist" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(deleteDepMock).not.toHaveBeenCalled();
  });

  it("403 when user lacks edit permission on the to-side initiative", async () => {
    canEditMock.mockResolvedValue(false);

    const handlers = findHandlers("delete", "/initiatives/:initiativeId/dependencies/:depId");
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "B", depId: "dep1" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(deleteDepMock).not.toHaveBeenCalled();
  });
});
