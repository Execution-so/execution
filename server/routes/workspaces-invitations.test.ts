/**
 * Handler-level test for DELETE /api/workspaces/:workspaceId/invitations/:invitationId.
 *
 * Mirrors the pattern from workspaces-pace.test.ts (the canonical handler-level
 * test pattern shipped in C-1). Mocks the db module + middleware + the
 * createAuditLog storage helper so we can exercise the registered Express
 * handler stack directly without booting the full server.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// server/lib/auth (transitive import via ./workspaces) validates JWT_SECRET at
// module load. Stub it before importing the router. vi.hoisted ensures this
// runs BEFORE the static `import workspacesRouter from "./workspaces"` below.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

vi.mock("../db", () => {
  // select(...).from(...).where(...).limit(...) -> Promise<rows[]>
  const selectLimit = vi.fn().mockResolvedValue([]);
  const selectWhere = vi.fn().mockReturnValue({ limit: selectLimit });
  const selectFrom = vi.fn().mockReturnValue({ where: selectWhere });
  const select = vi.fn().mockReturnValue({ from: selectFrom });

  // delete(...).where(...) -> Promise<void>
  const deleteWhere = vi.fn().mockResolvedValue(undefined);
  const del = vi.fn().mockReturnValue({ where: deleteWhere });

  // insert(...).values(...).returning() -> Promise<rows[]>
  const insertReturning = vi.fn().mockResolvedValue([]);
  const insert = vi.fn().mockReturnValue({
    values: vi.fn().mockReturnValue({ returning: insertReturning }),
  });

  return {
    db: { select, delete: del, insert },
    __mocks__: {
      select,
      selectFrom,
      selectWhere,
      selectLimit,
      del,
      deleteWhere,
      insertReturning,
    },
  };
});

const { sendEmailMock, isEmailConfiguredMock } = vi.hoisted(() => ({
  sendEmailMock: vi.fn(async () => null),
  isEmailConfiguredMock: vi.fn(() => true),
}));
vi.mock("../lib/email", () => ({
  sendEmail: sendEmailMock,
  isEmailConfigured: isEmailConfiguredMock,
}));
vi.mock("../lib/email-templates", () => ({
  renderInvitationEmail: vi.fn(() => "<p>invite</p>"),
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.params?.workspaceId ?? "ws1";
    req.workspaceRole = "admin";
    next();
  },
  requireAdmin: (req: any, res: any, next: any) => {
    if (req.__forbidAdmin) {
      return res.status(403).json({ error: "Admin access required" });
    }
    next();
  },
  requireOwner:  (_req: any, _res: any, next: any) => next(),
  // Layer 2 signal-link routes use requireEditor; include it so the router
  // module loads cleanly when mocking ../middleware/auth.
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

// Mock the entire storage module — workspaces.ts imports many helpers from it,
// but for this route we only care about createAuditLog. The rest are stubbed so
// that importing ./workspaces doesn't blow up at module-load time.
vi.mock("../storage", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  // Stubs for other named imports referenced by workspaces.ts (top-level imports
  // are evaluated at module load — must exist or the import fails).
  getWorkspace: vi.fn(),
  getWorkspaceBySlug: vi.fn(),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  getUserWorkspaces: vi.fn(),
  getWorkspaceMembers: vi.fn(),
  addWorkspaceMember: vi.fn(),
  updateWorkspaceMemberRole: vi.fn(),
  removeWorkspaceMember: vi.fn(),
  getWorkspaceMember: vi.fn(),
  getWorkspaceDashboardData: vi.fn(),
  getVelocityHistory: vi.fn(),
  getTeamDashboardBreakdown: vi.fn(),
  createDefaultTeam: vi.fn(),
  addUserToTeam: vi.fn(),
  getDefaultTeam: vi.fn(),
  getUserByEmail: vi.fn(),
  createUser: vi.fn(),
  createBetaFeedback: vi.fn(),
  getWorkspaceKeyResultsWithContext: vi.fn(),
  getWorkspaceKeyResultsForDashboard: vi.fn(),
  getUserTeamRole: vi.fn(),
  countWorkspaceCheckins: vi.fn(),
  hasAnyIntegration: vi.fn(),
  countWorkspaceMembers: vi.fn(),
  listWorkspacePaceInsightsFeed: vi.fn(),
  dismissPaceInsight: vi.fn(),
  listUnmappedCommits: vi.fn(),
  getUserTeams: vi.fn(),
}));

import workspacesRouter from "./workspaces";
import * as dbModule from "../db";
import * as storageModule from "../storage";

const { select, selectFrom, selectWhere, selectLimit, del, deleteWhere, insertReturning } = (
  dbModule as any
).__mocks__ as {
  select: ReturnType<typeof vi.fn>;
  selectFrom: ReturnType<typeof vi.fn>;
  selectWhere: ReturnType<typeof vi.fn>;
  selectLimit: ReturnType<typeof vi.fn>;
  del: ReturnType<typeof vi.fn>;
  deleteWhere: ReturnType<typeof vi.fn>;
  insertReturning: ReturnType<typeof vi.fn>;
};

const createAuditLogMock = (storageModule as any).createAuditLog as ReturnType<
  typeof vi.fn
>;

function findHandler() {
  const stack = (workspacesRouter as any).stack as any[];
  for (const layer of stack) {
    if (
      layer.route?.path === "/:workspaceId/invitations/:invitationId" &&
      layer.route?.methods?.delete
    ) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error(
    "DELETE /:workspaceId/invitations/:invitationId handler not found",
  );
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

describe("DELETE /api/workspaces/:workspaceId/invitations/:invitationId", () => {
  beforeEach(() => {
    select.mockClear();
    selectFrom.mockClear();
    selectWhere.mockClear();
    selectLimit.mockClear();
    del.mockClear();
    deleteWhere.mockClear();
    createAuditLogMock.mockClear();
    // Reset default behaviors
    selectLimit.mockResolvedValue([]);
    deleteWhere.mockResolvedValue(undefined);
    createAuditLogMock.mockResolvedValue(undefined);
  });

  it("admin can revoke a pending invitation", async () => {
    selectLimit.mockResolvedValueOnce([
      {
        id: "inv1",
        workspaceId: "ws1",
        email: "alice@example.com",
        role: "editor",
        acceptedAt: null,
      },
    ]);

    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", invitationId: "inv1" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(select).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledTimes(1);
    expect(createAuditLogMock).toHaveBeenCalledTimes(1);
    expect(json).toHaveBeenCalledWith({ success: true });
  });

  it("non-admin gets 403", async () => {
    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", invitationId: "inv1" },
      body: {},
      headers: {},
      __forbidAdmin: true,
    };
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(select).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
    expect(createAuditLogMock).not.toHaveBeenCalled();
  });

  it("missing invitation returns 404", async () => {
    selectLimit.mockResolvedValueOnce([]);

    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", invitationId: "doesnotexist" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(del).not.toHaveBeenCalled();
    expect(createAuditLogMock).not.toHaveBeenCalled();
  });

  it("already-accepted invitation returns 410", async () => {
    selectLimit.mockResolvedValueOnce([
      {
        id: "inv1",
        workspaceId: "ws1",
        email: "alice@example.com",
        role: "editor",
        acceptedAt: new Date(),
      },
    ]);

    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", invitationId: "inv1" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(410);
    expect(del).not.toHaveBeenCalled();
    expect(createAuditLogMock).not.toHaveBeenCalled();
  });

  it("writes audit log entry on successful revoke", async () => {
    selectLimit.mockResolvedValueOnce([
      {
        id: "inv1",
        workspaceId: "ws1",
        email: "bob@example.com",
        role: "viewer",
        acceptedAt: null,
      },
    ]);

    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1", invitationId: "inv1" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);

    expect(createAuditLogMock).toHaveBeenCalledTimes(1);
    expect(createAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws1",
        userId: "u1",
        action: "invitation_revoked",
        metadata: expect.objectContaining({
          invitationId: "inv1",
          email: "bob@example.com",
          role: "viewer",
        }),
      }),
    );
  });
});

describe("POST /api/workspaces/:workspaceId/members/invite", () => {
  function findInviteHandler() {
    const layer = ((workspacesRouter as any).stack as any[]).find(
      (l) => l.route?.path === "/:workspaceId/members/invite" && l.route?.methods?.post,
    );
    if (!layer) throw new Error("POST /:workspaceId/members/invite handler not found");
    return layer.route.stack.map((s: any) => s.handle);
  }

  /** Invites a brand-new email and returns [status code, response body]. */
  async function invite() {
    selectLimit.mockResolvedValue([]); // no such user, no pending invitation
    insertReturning.mockResolvedValueOnce([
      {
        id: "inv9",
        email: "new@example.com",
        role: "editor",
        invitationToken: "tok_abc",
        expiresAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    ]);
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const req: any = {
      params: { workspaceId: "ws1" },
      body: { email: "new@example.com", role: "editor" },
      headers: {},
    };
    await runHandlerStack(findInviteHandler(), req, { status, json } as any);
    return [status.mock.calls[0]?.[0], json.mock.calls[0]?.[0]] as const;
  }

  beforeEach(() => {
    sendEmailMock.mockClear();
    isEmailConfiguredMock.mockReturnValue(true);
  });

  it("mails the accept link and keeps it out of the response when email works", async () => {
    const [code, body] = await invite();

    expect(code).toBe(201);
    expect(body.data.invitation).toMatchObject({ id: "inv9", email: "new@example.com" });
    expect(body.data.invitation).not.toHaveProperty("acceptUrl");
    expect(JSON.stringify(body)).not.toContain("tok_abc");
    expect(sendEmailMock.mock.calls[0]![3]).toEqual({
      link: expect.stringMatching(/\/invitations\/tok_abc$/),
    });
  });

  it("returns the accept link to the admin when the server has no email", async () => {
    isEmailConfiguredMock.mockReturnValue(false);

    const [code, body] = await invite();

    expect(code).toBe(201);
    expect(body.data.invitation.acceptUrl).toMatch(/\/invitations\/tok_abc$/);
  });
});
