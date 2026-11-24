/**
 * Route test for POST /api/system-admin/workspaces/:workspaceId/ingest-signals
 * (F2 slice 1, 2026-09-16). The route reuses the daily job's
 * ingestSignalsForWorkspace so a system admin can prove a signal pipe today
 * instead of waiting for the 07:00 UTC timer. Auth, storage, db and ingest
 * are mocked; this pins routing, the flag gate and the response envelope.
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

const { ingestMock, auditMock, flagState } = vi.hoisted(() => ({
  ingestMock: vi.fn(),
  auditMock: vi.fn(async () => undefined),
  flagState: { on: true },
}));
vi.mock("../lib/signals/ingest", () => ({ ingestSignalsForWorkspace: ingestMock }));
vi.mock("../lib/signals/signal-fabric-flag", () => ({ isSignalFabricEnabled: () => flagState.on }));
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

describe("POST /api/system-admin/workspaces/:workspaceId/ingest-signals", () => {
  beforeEach(() => {
    authState.admin = true;
    flagState.on = true;
    ingestMock.mockReset();
    auditMock.mockClear();
  });

  it("runs the ingest for that workspace and returns the counts", async () => {
    ingestMock.mockResolvedValueOnce({ ingested: 2, failed: 1, skipped: 0 });
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/ingest-signals");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { ingested: 2, failed: 1, skipped: 0 } });
    expect(ingestMock).toHaveBeenCalledWith("ws-1");
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "workspace_signals_ingested", entityId: "ws-1", userId: "admin-1" })
    );
  });

  it("returns 409 and does not ingest when the signal fabric flag is off", async () => {
    flagState.on = false;
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/ingest-signals");
    expect(res.status).toBe(409);
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("is refused for non system admins", async () => {
    authState.admin = false;
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/ingest-signals");
    expect(res.status).toBe(403);
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("returns 500 with the envelope when the ingest throws", async () => {
    ingestMock.mockRejectedValueOnce(new Error("pool exhausted"));
    const res = await request(app()).post("/api/system-admin/workspaces/ws-1/ingest-signals");
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});
