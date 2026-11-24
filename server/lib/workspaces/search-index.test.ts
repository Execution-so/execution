/**
 * Handler-level tests for GET /api/workspaces/:workspaceId/search-index.
 *
 * Mirrors the workspaces-pace test pattern: mock the DB module + middleware,
 * then exercise the registered Express route handler stack via mock req/res.
 * The +1 cap-detection logic is the main thing worth a regression guard.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// server/lib/auth (transitive import via ./workspaces) validates JWT_SECRET at
// module load. Stub it before importing the router. vi.hoisted ensures this
// runs BEFORE the static `import workspacesRouter from "../../routes/workspaces"` below.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

// DB mock — chainable select().from().where().orderBy().limit() returning the
// per-table fixture set in each test. The route fires three parallel queries
// via Promise.all; we dispatch by looking at the columns object passed to
// select() (initiatives selects {id, title}, plans selects {id, name}, teams
// selects {id, name, color}).
const fixtures = {
  initiatives: [] as Array<{ id: string; title: string }>,
  plans: [] as Array<{ id: string; name: string }>,
  teams: [] as Array<{ id: string; name: string; color: string | null }>,
};

// vi.hoisted runs BEFORE vi.mock, so we can reference these mocks from the
// factory function below (which is also hoisted).
const { selectMock } = vi.hoisted(() => {
  return {
    selectMock: vi.fn(),
  };
});

// vitest.config.ts aliases "../db" to a stub at
// server/lib/dashboard/__mocks__/db-stub.ts. Mock that exact path so our
// `db.select` overrides the bare-object stub.
vi.mock("../dashboard/__mocks__/db-stub", () => ({
  db: { select: selectMock },
  pool: {},
  checkDatabaseConnection: async () => false,
}));

vi.mock("../../middleware/auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    // If the test sets req.__noAuth, bail with 401.
    if (req.__noAuth) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    req.user = { id: "u1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.params?.workspaceId ?? "ws1";
    req.workspaceRole = "owner";
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

import workspacesRouter from "../../routes/workspaces";

function findHandler() {
  const stack = (workspacesRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === "/:workspaceId/search-index") {
      const methods = layer.route.methods;
      if (methods.get) {
        return layer.route.stack.map((s: any) => s.handle);
      }
    }
  }
  throw new Error("GET /:workspaceId/search-index handler not found");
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
  const headers: Record<string, string> = {};
  const res: any = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    setHeader: vi.fn().mockImplementation((k: string, v: string) => {
      headers[k] = v;
    }),
    getHeader: (k: string) => headers[k],
    headers,
  };
  return res;
}

function makeChain(rows: any[]) {
  const chain: any = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: (n: number) => Promise.resolve(rows.slice(0, n)),
  };
  return chain;
}

describe("GET /api/workspaces/:workspaceId/search-index", () => {
  beforeEach(() => {
    fixtures.initiatives.length = 0;
    fixtures.plans.length = 0;
    fixtures.teams.length = 0;
    selectMock.mockReset();
    selectMock.mockImplementation((columns: any) => {
      // Differentiate by selected columns. plans → has `name`, no `color`,
      // no `title`. teams → has `name` AND `color`. initiatives → has `title`.
      if (columns && "title" in columns) return makeChain(fixtures.initiatives);
      if (columns && "color" in columns) return makeChain(fixtures.teams);
      return makeChain(fixtures.plans);
    });
  });

  it("requires auth + workspace membership", async () => {
    const handlers = findHandler();
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1" },
      headers: {},
      __noAuth: true,
    };
    await runHandlerStack(handlers, req, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("returns initiatives + plans + teams capped at 500/200/100 with truncated flags", async () => {
    // Seed 501 initiatives, 50 plans, 5 teams — only initiatives should
    // hit the truncated flag.
    for (let i = 0; i < 501; i++) {
      fixtures.initiatives.push({ id: `i${i}`, title: `Init ${i}` });
    }
    for (let i = 0; i < 50; i++) {
      fixtures.plans.push({ id: `p${i}`, name: `Plan ${i}` });
    }
    for (let i = 0; i < 5; i++) {
      fixtures.teams.push({ id: `t${i}`, name: `Team ${i}`, color: "#10b981" });
    }

    const handlers = findHandler();
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.json).toHaveBeenCalledTimes(1);
    const payload = (res.json as any).mock.calls[0][0];
    expect(payload.success).toBe(true);
    expect(payload.data.initiatives).toHaveLength(500);
    expect(payload.data.plans).toHaveLength(50);
    expect(payload.data.teams).toHaveLength(5);
    expect(payload.data.truncated).toEqual({
      initiatives: true,
      plans: false,
      teams: false,
    });
  });

  it("sets Cache-Control: private, max-age=60 header", async () => {
    fixtures.initiatives.push({ id: "i1", title: "Ship beta" });
    fixtures.plans.push({ id: "p1", name: "Q2" });
    fixtures.teams.push({ id: "t1", name: "Eng", color: "#10b981" });

    const handlers = findHandler();
    const res = makeRes();
    const req: any = {
      params: { workspaceId: "ws1" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(res.setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "private, max-age=60",
    );
  });
});
