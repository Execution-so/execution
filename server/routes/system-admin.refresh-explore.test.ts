/**
 * Route test for POST /api/system-admin/workspaces/:workspaceId/refresh-explore
 * (F2 slice 2, 2026-09-16). Mirrors the ingest-signals trigger (#381): the
 * route reuses the daily job's runRefreshExplore scoped to one workspace so a
 * system admin can prove the Composio surface probe today instead of waiting
 * for the 06:00 UTC timer. Auth, storage, db and the job are mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

const authState = { admin: true };
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "admin-1" };
    next();
  },
  requireSystemAdmin: (_req: any, res: any, next: any) => {
    if (!authState.admin) return res.status(403).json({ error: "Forbidden" });
    next();
  },
}));

const { refreshMock, auditMock } = vi.hoisted(() => ({
  refreshMock: vi.fn(),
  auditMock: vi.fn(async () => undefined),
}));
vi.mock("../lib/integrations/refresh-explore/orchestrator", () => ({ runRefreshExplore: refreshMock }));
vi.mock("../lib/signals/ingest", () => ({ ingestSignalsForWorkspace: vi.fn() }));
vi.mock("../lib/signals/signal-fabric-flag", () => ({ isSignalFabricEnabled: () => true }));
vi.mock("../storage", () => ({
  getPlatformStats: vi.fn(), getBetaApplicationStats: vi.fn(), getAllBetaApplications: vi.fn(),
  updateBetaApplication: vi.fn(), getAllPlatformUsers: vi.fn(), softDeleteUser: vi.fn(),
  getAllBetaFeedback: vi.fn(), createAuditLog: auditMock, getUser: vi.fn(),
}));
vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../lib/email-templates", () => ({ renderBetaApprovalEmail: vi.fn() }));
vi.mock("../lib/onboarding/gap-store", () => ({ aggregateReadGaps: vi.fn() }));
vi.mock("../db", () => ({ db: {} }));

import systemAdminRouter from "./system-admin";

function app() {
  const a = express();
  a.use(express.json());
  a.use("/api/system-admin", systemAdminRouter);
  return a;
}

describe("POST /api/system-admin/workspaces/:workspaceId/refresh-explore", () => {
  beforeEach(() => {
    authState.admin = true;
    refreshMock.mockReset();
    auditMock.mockClear();
  });

  it("runs the refresh-explore job for that workspace only and audits it", async () => {
    refreshMock.mockResolvedValueOnce(undefined);
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/refresh-explore");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(refreshMock).toHaveBeenCalledWith({ workspaceId: "ws-1" });
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "workspace_refresh_explored", entityId: "ws-1", userId: "admin-1" })
    );
  });

  it("is refused for non system admins", async () => {
    authState.admin = false;
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/refresh-explore");
    expect(res.status).toBe(403);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("returns 500 with the envelope when the job throws", async () => {
    refreshMock.mockRejectedValueOnce(new Error("pool exhausted"));
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/refresh-explore");
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});
