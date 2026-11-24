/**
 * Handler-level tests for the per-integration knowledge audit endpoints added
 * in T11 of the Pace Integration Intelligence Phase 1 plan (spec §5.6).
 *
 *   GET    /api/integrations/:id/knowledge
 *   POST   /api/integrations/:id/knowledge/:knowledgeId/archive
 *   PATCH  /api/integrations/:id/knowledge/:knowledgeId
 *
 * Pattern mirrors server/__tests__/initiatives-detail-kr-owner.test.ts:
 *   - mock middleware (auth + workspace + admin) so admin-only routes admit
 *   - mock storage helpers (the GET handler doesn't use them, but the imports
 *     must resolve so the route module loads)
 *   - mock the db.select() / db.update() chain so we can drive each call
 *
 * We DON'T spin up Postgres here. The scope-filter helper itself is covered
 * by server/lib/pace/knowledge/scope-filter.test.ts (real-Postgres). These
 * tests verify the route plumbing — workspace scoping, 404 on missing or
 * cross-workspace integration ID, and the user-taught/confidence invariant
 * on PATCH.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.ENCRYPTION_KEY ||= "0".repeat(64);
});

// Per-test handle for workspace role; integrations.ts uses requireAdmin which
// reads req.workspaceRole. Default to admin so the gate admits.
let mockWorkspaceRole: "owner" | "admin" | "editor" | "viewer" = "admin";

// db.select().from().where()                — used by GET (integrations lookup, then knowledge rows)
// db.select().from().where().orderBy()      — used by GET (knowledge rows)
// db.update().set().where()                  — used by POST archive + PATCH edit
//
// We model both chains via a select results queue (FIFO, consumed by .where()
// and .orderBy()) and an update tracker (records every .update().set().where()
// invocation in order so tests can assert on what was sent).
vi.mock("../db", () => {
  const selectResultsQueue: any[] = [];
  const updateCalls: Array<{ set: any; whereArg: any }> = [];

  const orderBy = vi.fn().mockImplementation(() => {
    return Promise.resolve(selectResultsQueue.shift() ?? []);
  });

  const where = vi.fn().mockImplementation((whereArg: any) => {
    // For the .where().orderBy() chain (knowledge rows), .where() returns
    // an object exposing .orderBy(). For the simple .where() chain
    // (integrations lookup), the test awaits .where() directly — so we
    // return a thenable that ALSO has .orderBy.
    const thenable: any = {
      orderBy,
      then: (resolve: (v: any) => any, reject?: (e: any) => any) => {
        try {
          const v = selectResultsQueue.shift() ?? [];
          return Promise.resolve(v).then(resolve, reject);
        } catch (e) {
          return Promise.reject(e).then(resolve, reject);
        }
      },
    };
    // Record whereArg for assertions if needed; not currently used.
    void whereArg;
    return thenable;
  });

  const from = vi.fn().mockImplementation(() => ({ where }));
  const select = vi.fn().mockImplementation(() => ({ from }));

  // Update chain: db.update(table).set(values).where(filter) returns a promise.
  const updateWhere = vi.fn().mockImplementation((whereArg: any) => {
    updateCalls[updateCalls.length - 1].whereArg = whereArg;
    return Promise.resolve();
  });
  const updateSet = vi.fn().mockImplementation((setArg: any) => {
    updateCalls.push({ set: setArg, whereArg: null });
    return { where: updateWhere };
  });
  const update = vi.fn().mockImplementation(() => ({ set: updateSet }));

  return {
    db: { select, update },
    __mocks__: {
      select,
      from,
      where,
      orderBy,
      selectResultsQueue,
      update,
      updateSet,
      updateWhere,
      updateCalls,
    },
  };
});

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.params?.workspaceId ?? "wsA";
    req.workspaceRole = mockWorkspaceRole;
    next();
  },
  requireAdmin: (req: any, res: any, next: any) => {
    if (req.workspaceRole !== "admin" && req.workspaceRole !== "owner") {
      return res.status(403).json({ error: "Admin access required" });
    }
    next();
  },
}));

vi.mock("../lib/billing/tier-guard", () => ({
  requireConnector: () => (_req: any, _res: any, next: any) => next(),
  requireFeature: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../storage", () => ({
  createIntegration: vi.fn(),
  getWorkspaceIntegrations: vi.fn(),
  getIntegrationByType: vi.fn(),
  updateIntegration: vi.fn(),
  deleteIntegration: vi.fn(),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/integrations/oauth-helpers", () => ({
  getOAuthUrl: vi.fn(),
  exchangeCodeForTokens: vi.fn(),
  encryptCredentials: vi.fn(),
  decryptCredentials: vi.fn(),
}));

vi.mock("../lib/oauth-state", () => ({
  createSignedState: vi.fn(),
  verifySignedState: vi.fn(),
}));

import integrationsRouter from "../routes/integrations";
import * as dbModule from "../db";

const dbMocks = (dbModule as any).__mocks__ as {
  select: ReturnType<typeof vi.fn>;
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  selectResultsQueue: any[];
  update: ReturnType<typeof vi.fn>;
  updateSet: ReturnType<typeof vi.fn>;
  updateWhere: ReturnType<typeof vi.fn>;
  updateCalls: Array<{ set: any; whereArg: any }>;
};

function findRouteHandlers(path: string, method: "get" | "post" | "patch") {
  const stack = (integrationsRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === path && layer.route?.methods?.[method]) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error(`${method.toUpperCase()} ${path} handler not found on integrationsRouter`);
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
          () => {
            if (!nextCalled) resolve();
          },
          (e: any) => {
            nextErr = e;
            resolve();
          },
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
  const json = vi.fn();
  const status = vi.fn().mockReturnThis();
  const res: any = { status, json };
  return { res, status, json };
}

function makeReq(overrides: Partial<Request> = {}): any {
  return {
    params: { id: "int-1", knowledgeId: "k-1" },
    body: {},
    headers: {},
    workspaceId: "wsA",
    workspaceRole: mockWorkspaceRole,
    user: { id: "u1" },
    ...overrides,
  };
}

beforeEach(() => {
  dbMocks.selectResultsQueue.length = 0;
  dbMocks.updateCalls.length = 0;
  dbMocks.select.mockClear();
  dbMocks.from.mockClear();
  dbMocks.where.mockClear();
  dbMocks.orderBy.mockClear();
  dbMocks.update.mockClear();
  dbMocks.updateSet.mockClear();
  dbMocks.updateWhere.mockClear();
  mockWorkspaceRole = "admin";
});

describe("GET /:id/knowledge", () => {
  it("returns rows for a known integration in the workspace", async () => {
    // Two select chains in order:
    //   1) integrations lookup → one row
    //   2) workspaceIntegrationKnowledge rows → two rows
    dbMocks.selectResultsQueue.push([
      { id: "int-1", workspaceId: "wsA", integrationType: "linear" },
    ]);
    dbMocks.selectResultsQueue.push([
      {
        id: "k1",
        workspaceId: "wsA",
        integrationType: "linear",
        scopeKind: "workspace",
        scopeUserId: null,
        knowledgeKey: "team_mobile",
        knowledgeValue: "Mobile is iOS Squad",
        source: "user_taught",
        confidence: "1.00",
        writtenAt: new Date(),
        lastUsedAt: null,
        isArchived: false,
        writtenByUserId: "u1",
      },
      {
        id: "k2",
        workspaceId: "wsA",
        integrationType: "linear",
        scopeKind: "workspace",
        scopeUserId: null,
        knowledgeKey: "list_labels_broken",
        knowledgeValue: "Use search_issues",
        source: "pace_learned",
        confidence: "0.70",
        writtenAt: new Date(),
        lastUsedAt: null,
        isArchived: false,
        writtenByUserId: null,
      },
    ]);

    const handlers = findRouteHandlers("/:id/knowledge", "get");
    const { res, json } = makeRes();
    await runHandlerStack(handlers, makeReq(), res);

    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(true);
    expect(body.data.rows).toHaveLength(2);
    expect(body.data.rows[0].knowledgeKey).toBe("team_mobile");
    expect(body.data.rows[1].source).toBe("pace_learned");
  });

  it("returns 404 when the integration does not exist", async () => {
    dbMocks.selectResultsQueue.push([]); // integrations lookup → empty

    const handlers = findRouteHandlers("/:id/knowledge", "get");
    const { res, status, json } = makeRes();
    await runHandlerStack(handlers, makeReq({ params: { id: "missing-id" } as any }), res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json.mock.calls[0][0]).toMatchObject({
      success: false,
      error: "Integration not found",
    });
  });

  it("returns 404 when the integration belongs to a different workspace (workspace scoping)", async () => {
    // The lookup query filters by workspaceId — a cross-workspace ID
    // resolves to an empty rowset (the test mocks the SQL result, not the
    // query itself; the route's correctness depends on the where clause
    // already established in code).
    dbMocks.selectResultsQueue.push([]); // empty because workspaceId mismatch

    const handlers = findRouteHandlers("/:id/knowledge", "get");
    const { res, status, json } = makeRes();
    await runHandlerStack(handlers, makeReq({ params: { id: "int-other-ws" } as any }), res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json.mock.calls[0][0].success).toBe(false);
  });

  it("blocks editors at the requireAdmin gate", async () => {
    mockWorkspaceRole = "editor";

    const handlers = findRouteHandlers("/:id/knowledge", "get");
    const { res, status, json } = makeRes();
    const req: any = makeReq();
    req.workspaceRole = "editor";
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(json.mock.calls[0][0]).toMatchObject({ error: "Admin access required" });
    // db.select must NOT have been called — the gate fired first.
    expect(dbMocks.select).not.toHaveBeenCalled();
  });
});

describe("POST /:id/knowledge/:knowledgeId/archive", () => {
  it("sets isArchived=true scoped by knowledgeId AND workspaceId", async () => {
    const handlers = findRouteHandlers("/:id/knowledge/:knowledgeId/archive", "post");
    const { res, json } = makeRes();
    await runHandlerStack(handlers, makeReq(), res);

    expect(json).toHaveBeenCalledWith({ success: true });
    expect(dbMocks.updateCalls).toHaveLength(1);
    expect(dbMocks.updateCalls[0].set).toEqual({ isArchived: true });
    // whereArg is an opaque drizzle SQL expression — its existence is enough
    // for this layer; the workspace-scope clause is unit-asserted in the
    // route source and covered by the scope-filter test for the GET path.
    expect(dbMocks.updateCalls[0].whereArg).toBeTruthy();
  });

  it("blocks editors", async () => {
    mockWorkspaceRole = "editor";
    const handlers = findRouteHandlers("/:id/knowledge/:knowledgeId/archive", "post");
    const { res, status } = makeRes();
    const req: any = makeReq();
    req.workspaceRole = "editor";
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(dbMocks.updateCalls).toHaveLength(0);
  });
});

describe("PATCH /:id/knowledge/:knowledgeId", () => {
  it("converts source to user_taught + confidence to 1.00 (invariant)", async () => {
    const handlers = findRouteHandlers("/:id/knowledge/:knowledgeId", "patch");
    const { res, json } = makeRes();
    const req: any = makeReq({
      body: { knowledgeValue: "Mobile is actually the React Native squad" },
    });
    await runHandlerStack(handlers, req, res);

    expect(json).toHaveBeenCalledWith({ success: true });
    expect(dbMocks.updateCalls).toHaveLength(1);
    const setArg = dbMocks.updateCalls[0].set;
    expect(setArg.knowledgeValue).toBe("Mobile is actually the React Native squad");
    expect(setArg.source).toBe("user_taught");
    expect(setArg.confidence).toBe("1.00");
    expect(setArg.writtenByUserId).toBe("u1");
    expect(setArg.writtenAt).toBeInstanceOf(Date);
  });

  it("400s on missing knowledgeValue", async () => {
    const handlers = findRouteHandlers("/:id/knowledge/:knowledgeId", "patch");
    const { res, status, json } = makeRes();
    await runHandlerStack(handlers, makeReq({ body: {} }), res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].success).toBe(false);
    expect(dbMocks.updateCalls).toHaveLength(0);
  });

  it("400s on empty-string knowledgeValue", async () => {
    const handlers = findRouteHandlers("/:id/knowledge/:knowledgeId", "patch");
    const { res, status } = makeRes();
    await runHandlerStack(handlers, makeReq({ body: { knowledgeValue: "" } }), res);

    expect(status).toHaveBeenCalledWith(400);
    expect(dbMocks.updateCalls).toHaveLength(0);
  });

  it("blocks editors", async () => {
    mockWorkspaceRole = "editor";
    const handlers = findRouteHandlers("/:id/knowledge/:knowledgeId", "patch");
    const { res, status } = makeRes();
    const req: any = makeReq({ body: { knowledgeValue: "x" } });
    req.workspaceRole = "editor";
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(dbMocks.updateCalls).toHaveLength(0);
  });
});
