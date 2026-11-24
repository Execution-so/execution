/**
 * Handler-level test for GET /api/workspaces/:workspaceId/pulse-insights/by-entity
 *
 * Mirrors the queue-based mock pattern from
 * server/__tests__/agent-actions-entity-filter.test.ts. We exercise the
 * registered Express handler stack directly and mock the storage helper
 * `getLatestActivePaceInsightForEntity` plus the auth middlewares.
 *
 * The pulse_insights table uses `relatedEntityType` + `relatedEntityId`
 * columns directly (unlike agent_actions which uses linked* columns), so
 * the storage helper applies the filters as-is. Active = `isDismissed=false`.
 *
 * The tests assert:
 *   1) Returns the most recent active insight for entityType=initiative + entityId=<id>
 *   2) Returns null when no insights exist for the entity
 *   3) 400 on missing entityType
 *   4) 400 on missing entityId
 *   5) Filters out dismissed insights (storage layer concern — mock returns
 *      only the active row to mimic real DB behavior)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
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
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../storage", () => ({
  // Helpers imported by routes/workspaces.ts at module load — provide stubs so
  // the import succeeds. Only `getLatestActivePaceInsightForEntity` matters
  // for the assertions in this file.
  getLatestActivePaceInsightForEntity: vi.fn(),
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
  createAuditLog: vi.fn(),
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

import workspacesRouter from "../routes/workspaces";
import * as storageModule from "../storage";

const getLatestActivePaceInsightForEntityMock = (storageModule as any)
  .getLatestActivePaceInsightForEntity as ReturnType<typeof vi.fn>;

function findByEntityHandler() {
  const stack = (workspacesRouter as any).stack as any[];
  for (const layer of stack) {
    if (
      layer.route?.path === "/:workspaceId/pulse-insights/by-entity" &&
      layer.route?.methods?.get
    ) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error("GET /:workspaceId/pulse-insights/by-entity handler not found");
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

describe("GET /api/workspaces/:workspaceId/pulse-insights/by-entity", () => {
  beforeEach(() => {
    getLatestActivePaceInsightForEntityMock.mockReset();
  });

  it("returns the most recent active insight for entityType=initiative + entityId=<id>", async () => {
    const insightRow = {
      id: "ins1",
      workspaceId: "ws1",
      insightType: "risk",
      title: "Initiative is at risk",
      description: "...",
      severity: "high",
      relatedEntityType: "initiative",
      relatedEntityId: "initA",
      isRead: false,
      isDismissed: false,
      createdAt: new Date("2026-05-04T12:00:00Z"),
    };
    getLatestActivePaceInsightForEntityMock.mockResolvedValueOnce(insightRow);

    const handlers = findByEntityHandler();
    const json = vi.fn();
    const status = vi.fn().mockReturnThis();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      query: { entityType: "initiative", entityId: "initA" },
      headers: {},
      workspaceId: "ws1",
      user: { id: "u1" },
    };
    await runHandlerStack(handlers, req, res);

    expect(getLatestActivePaceInsightForEntityMock).toHaveBeenCalledTimes(1);
    expect(getLatestActivePaceInsightForEntityMock).toHaveBeenCalledWith({
      workspaceId: "ws1",
      entityType: "initiative",
      entityId: "initA",
    });

    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(true);
    expect(body.data).toEqual(insightRow);
  });

  it("returns null in data when no insights exist for the entity", async () => {
    getLatestActivePaceInsightForEntityMock.mockResolvedValueOnce(null);

    const handlers = findByEntityHandler();
    const json = vi.fn();
    const status = vi.fn().mockReturnThis();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      query: { entityType: "initiative", entityId: "does-not-exist" },
      headers: {},
      workspaceId: "ws1",
      user: { id: "u1" },
    };
    await runHandlerStack(handlers, req, res);

    expect(getLatestActivePaceInsightForEntityMock).toHaveBeenCalledTimes(1);
    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(true);
    expect(body.data).toBeNull();
  });

  it("returns 400 when entityType is missing", async () => {
    const handlers = findByEntityHandler();
    const json = vi.fn();
    const status = vi.fn().mockReturnThis();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      query: { entityId: "initA" },
      headers: {},
      workspaceId: "ws1",
      user: { id: "u1" },
    };
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/entityType.*entityId|entityType/i);
    // Storage helper must NOT be called when params are invalid.
    expect(getLatestActivePaceInsightForEntityMock).not.toHaveBeenCalled();
  });

  it("returns 400 when entityId is missing", async () => {
    const handlers = findByEntityHandler();
    const json = vi.fn();
    const status = vi.fn().mockReturnThis();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      query: { entityType: "initiative" },
      headers: {},
      workspaceId: "ws1",
      user: { id: "u1" },
    };
    await runHandlerStack(handlers, req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/entityId|entityType.*entityId/i);
    expect(getLatestActivePaceInsightForEntityMock).not.toHaveBeenCalled();
  });

  it("returns the active row when storage filters out a dismissed insight", async () => {
    // Storage layer is responsible for the isDismissed=false filter; the
    // route just forwards the (workspaceId, entityType, entityId) tuple.
    // We mimic real DB behavior: even though there is a dismissed row in
    // the table for the same entity, storage returns ONLY the active one.
    const activeRow = {
      id: "ins-active",
      workspaceId: "ws1",
      insightType: "risk",
      title: "Active insight",
      description: null,
      severity: "medium",
      relatedEntityType: "initiative",
      relatedEntityId: "initA",
      isRead: false,
      isDismissed: false,
      createdAt: new Date("2026-05-04T10:00:00Z"),
    };
    getLatestActivePaceInsightForEntityMock.mockResolvedValueOnce(activeRow);

    const handlers = findByEntityHandler();
    const json = vi.fn();
    const status = vi.fn().mockReturnThis();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      query: { entityType: "initiative", entityId: "initA" },
      headers: {},
      workspaceId: "ws1",
      user: { id: "u1" },
    };
    await runHandlerStack(handlers, req, res);

    expect(getLatestActivePaceInsightForEntityMock).toHaveBeenCalledWith({
      workspaceId: "ws1",
      entityType: "initiative",
      entityId: "initA",
    });
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(true);
    expect(body.data).toEqual(activeRow);
    expect(body.data.isDismissed).toBe(false);
  });
});
