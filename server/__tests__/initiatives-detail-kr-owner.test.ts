/**
 * Handler-level test for GET /api/workspaces/:workspaceId/initiatives/:initiativeId.
 *
 * Mirrors the pattern from server/routes/workspaces-pace.test.ts and
 * server/routes/workspaces-invitations.test.ts (the canonical handler-level
 * test pattern). Mocks db + middleware + storage helpers + lib helpers so we
 * can exercise the registered Express handler stack directly without booting
 * the server.
 *
 * Verifies that the GET response includes a `kr` summary (with computed
 * progressPercent) and an `owner` profile inline, as required by the
 * Initiative Detail v2 rail card "KR alignment".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// server/lib/auth (transitive) validates JWT_SECRET at module load.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

// db.select() chain mock. The GET handler uses several shapes:
//   select().from(t).where(...)               -> Promise<rows[]>          (krLinks, tags, kr, owner)
//   select(...).from(t).innerJoin(...).where(...).orderBy(...) -> Promise (comments)
// We make the chain dispatch each call to a queue (FIFO) so the test controls
// what each `.where(...)` / `.orderBy(...)` resolves to in call order.
vi.mock("../db", () => {
  const selectResultsQueue: any[] = [];

  const orderBy = vi.fn().mockImplementation(() => {
    return Promise.resolve(selectResultsQueue.shift() ?? []);
  });
  const innerJoinWhere = vi.fn().mockReturnValue({ orderBy });
  const innerJoin = vi.fn().mockReturnValue({ where: innerJoinWhere });

  const where = vi.fn().mockImplementation(() => {
    // For comments path, .where() is followed by .orderBy() — in that case
    // the test mocks innerJoinWhere directly. For the simple path, .where()
    // resolves directly. We disambiguate via call-site: simple `.where()` is
    // awaited as a promise; comments goes through innerJoin -> where ->
    // orderBy. We model the simple path here and the comments path via the
    // separate innerJoinWhere chain above.
    return Promise.resolve(selectResultsQueue.shift() ?? []);
  });

  const from = vi.fn().mockImplementation(() => {
    return {
      where,
      innerJoin,
    };
  });

  const select = vi.fn().mockImplementation(() => ({ from }));

  return {
    db: { select },
    __mocks__: {
      select,
      from,
      where,
      innerJoin,
      innerJoinWhere,
      orderBy,
      selectResultsQueue,
    },
  };
});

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
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

// Storage helpers — only `getInitiative` matters for this route, but the
// module's other named imports must exist so importing initiatives.ts doesn't
// fail at module load.
vi.mock("../storage", () => ({
  getInitiative: vi.fn(),
  getWorkspaceInitiatives: vi.fn(),
  createInitiative: vi.fn(),
  updateInitiative: vi.fn(),
  deleteInitiative: vi.fn(),
  linkInitiativeToKR: vi.fn(),
  unlinkInitiativeFromKR: vi.fn(),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  getWorkspaceKeyResultsWithContext: vi.fn(),
  getWorkspaceRoadmapData: vi.fn(),
  getWorkspaceInitiativeDependencies: vi.fn(),
  createInitiativeDependency: vi.fn(),
  deleteInitiativeDependency: vi.fn(),
  getTeam: vi.fn(),
  getIntegrationByType: vi.fn(),
  updateIntegration: vi.fn(),
}));

vi.mock("../lib/teams/team-access", () => ({
  canAssignToTeam: vi.fn(),
  resolveDefaultTeamId: vi.fn(),
  TeamAccessError: class TeamAccessError extends Error {},
}));

vi.mock("../lib/initiatives/assignees", () => ({
  setInitiativeAssignees: vi.fn(),
  getInitiativeAssignees: vi.fn().mockResolvedValue([]),
}));

vi.mock("../lib/notifications/assignment", () => ({
  notifyInitiativeAssigned: vi.fn(),
}));

vi.mock("../lib/workspace/validate-members", () => ({
  findNonWorkspaceMembers: vi.fn(),
}));

import initiativesRouter from "../routes/initiatives";
import * as dbModule from "../db";
import * as storageModule from "../storage";
import * as assigneesModule from "../lib/initiatives/assignees";

const { select, from, where, innerJoin, innerJoinWhere, orderBy, selectResultsQueue } = (
  dbModule as any
).__mocks__ as {
  select: ReturnType<typeof vi.fn>;
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  innerJoin: ReturnType<typeof vi.fn>;
  innerJoinWhere: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  selectResultsQueue: any[];
};

const getInitiativeMock = (storageModule as any).getInitiative as ReturnType<
  typeof vi.fn
>;
const getInitiativeAssigneesMock = (assigneesModule as any)
  .getInitiativeAssignees as ReturnType<typeof vi.fn>;

function findGetHandler() {
  const stack = (initiativesRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === "/:initiativeId" && layer.route?.methods?.get) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error("GET /:initiativeId handler not found");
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
    if (!nextCalled) return; // handler ended the response
  }
}

describe("GET /api/workspaces/:workspaceId/initiatives/:initiativeId", () => {
  beforeEach(() => {
    select.mockClear();
    from.mockClear();
    where.mockClear();
    innerJoin.mockClear();
    innerJoinWhere.mockClear();
    orderBy.mockClear();
    selectResultsQueue.length = 0;
    getInitiativeMock.mockReset();
    getInitiativeAssigneesMock.mockReset();
    getInitiativeAssigneesMock.mockResolvedValue([]);
  });

  it("includes kr summary with progressPercent and owner profile", async () => {
    getInitiativeMock.mockResolvedValueOnce({
      id: "init1",
      workspaceId: "ws1",
      teamId: "t1",
      title: "Ship onboarding v2",
      ownerId: "u1",
      startDate: "2026-01-01",
      endDate: "2026-03-31",
      status: "in_progress",
    });

    // Queue resolutions in the order the handler executes them.
    // 1) krLinks: select().from(initiativeKrLinks).where(...)
    selectResultsQueue.push([{ initiativeId: "init1", keyResultId: "kr1" }]);
    // 2) tags: select().from(initiativeTags).where(...)
    selectResultsQueue.push([{ initiativeId: "init1", tagName: "platform" }]);
    // 3) comments: select(...).from(initiativeComments).innerJoin(...).where(...).orderBy(...)
    //    Routed via the innerJoinWhere -> orderBy chain — its terminal `orderBy` shifts
    //    the queue. So the next item we push is the comments resolution.
    selectResultsQueue.push([]);
    // 4) kr lookup: select({...}).from(keyResults).where(eq(keyResults.id, krId))
    selectResultsQueue.push([
      {
        id: "kr1",
        title: "Onboarding completion rate",
        status: "on_track",
        currentValue: "60",
        baseline: "20",
        target: "100",
        unit: "%",
      },
    ]);
    // 5) owner lookup: select({...}).from(users).where(eq(users.id, ownerId))
    selectResultsQueue.push([
      {
        id: "u1",
        fullName: "Sohaib Thiab",
        avatarUrl: null,
      },
    ]);

    const handlers = findGetHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "init1" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0].data;

    // Existing fields preserved
    expect(body.initiative).toBeDefined();
    expect(body.initiative.id).toBe("init1");
    expect(body.keyResultIds).toEqual(["kr1"]);
    expect(body.tags).toEqual(["platform"]);
    expect(body.comments).toEqual([]);
    expect(body.assignees).toEqual([]);

    // New: kr summary
    expect(body.kr).toBeDefined();
    expect(body.kr).not.toBeNull();
    expect(body.kr.id).toBe("kr1");
    expect(body.kr.title).toBe("Onboarding completion rate");
    expect(body.kr.status).toBe("on_track");
    expect(body.kr.currentValue).toBe("60");
    expect(body.kr.baseline).toBe("20");
    expect(body.kr.target).toBe("100");
    expect(body.kr.unit).toBe("%");
    // (60 - 20) / (100 - 20) = 0.5 -> 50
    expect(body.kr.progressPercent).toBe(50);
    expect(typeof body.kr.progressPercent).toBe("number");
    expect(body.kr.progressPercent).toBeGreaterThanOrEqual(0);
    expect(body.kr.progressPercent).toBeLessThanOrEqual(100);

    // New: owner profile
    expect(body.owner).toBeDefined();
    expect(body.owner).not.toBeNull();
    expect(body.owner.id).toBe("u1");
    expect(body.owner.fullName).toBe("Sohaib Thiab");
    expect(body.owner.avatarUrl).toBeNull();
  });

  it("returns kr=null when no KR is linked", async () => {
    getInitiativeMock.mockResolvedValueOnce({
      id: "init2",
      workspaceId: "ws1",
      teamId: "t1",
      title: "Orphan initiative",
      ownerId: "u1",
      startDate: "2026-01-01",
      endDate: "2026-03-31",
      status: "in_progress",
    });

    // 1) krLinks: empty -> no KR fetch should happen
    selectResultsQueue.push([]);
    // 2) tags
    selectResultsQueue.push([]);
    // 3) comments (terminal orderBy)
    selectResultsQueue.push([]);
    // 4) owner lookup (no KR fetch interleaved)
    selectResultsQueue.push([
      { id: "u1", fullName: "Sohaib Thiab", avatarUrl: null },
    ]);

    const handlers = findGetHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "init2" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0].data;
    expect(body.keyResultIds).toEqual([]);
    expect(body.kr).toBeNull();
    expect(body.owner).toBeDefined();
    expect(body.owner.id).toBe("u1");
  });

  it("clamps progressPercent to [0, 100]", async () => {
    getInitiativeMock.mockResolvedValueOnce({
      id: "init3",
      workspaceId: "ws1",
      teamId: "t1",
      title: "Overshoot",
      ownerId: "u1",
      startDate: "2026-01-01",
      endDate: "2026-03-31",
      status: "in_progress",
    });

    selectResultsQueue.push([{ initiativeId: "init3", keyResultId: "kr3" }]);
    selectResultsQueue.push([]);
    selectResultsQueue.push([]);
    selectResultsQueue.push([
      {
        id: "kr3",
        title: "Overshoot KR",
        status: "achieved",
        currentValue: "200",
        baseline: "0",
        target: "100",
        unit: "count",
      },
    ]);
    selectResultsQueue.push([
      { id: "u1", fullName: "Sohaib Thiab", avatarUrl: null },
    ]);

    const handlers = findGetHandler();
    const json = vi.fn();
    const res: any = { status: vi.fn().mockReturnThis(), json };
    const req: any = {
      params: { workspaceId: "ws1", initiativeId: "init3" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    const body = json.mock.calls[0][0].data;
    expect(body.kr.progressPercent).toBe(100);
  });
});
