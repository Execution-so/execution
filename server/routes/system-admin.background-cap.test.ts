/**
 * Route test for PATCH /api/system-admin/workspaces/:workspaceId/background-cap
 * (F3 PR 1). A system admin sets or clears the per-workspace override of the
 * nightly background cap. Auth, storage and db are mocked; this pins the
 * validation, the 404, the column written, the audit row and the envelope.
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

const m = vi.hoisted(() => {
  const selectRows: { value: Array<{ cap: number | null }> } = { value: [] };
  const setSpy = vi.fn();
  const db = {
    select: vi.fn(() => ({
      from: () => ({ where: () => ({ limit: async () => selectRows.value }) }),
    })),
    update: vi.fn(() => ({
      set: (v: unknown) => {
        setSpy(v);
        return { where: async () => undefined };
      },
    })),
  };
  return { selectRows, setSpy, db, auditMock: vi.fn(async () => undefined) };
});
vi.mock("../db", () => ({ db: m.db }));
vi.mock("../storage", () => ({
  getPlatformStats: vi.fn(), getBetaApplicationStats: vi.fn(), getAllBetaApplications: vi.fn(),
  updateBetaApplication: vi.fn(), getAllPlatformUsers: vi.fn(), softDeleteUser: vi.fn(),
  getAllBetaFeedback: vi.fn(), createAuditLog: m.auditMock, getUser: vi.fn(),
}));
vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../lib/email-templates", () => ({ renderBetaApprovalEmail: vi.fn() }));
vi.mock("../lib/onboarding/gap-store", () => ({ aggregateReadGaps: vi.fn() }));

import systemAdminRouter from "./system-admin";

function app() {
  const a = express();
  a.use(express.json());
  a.use("/api/system-admin", systemAdminRouter);
  return a;
}

const patch = (body: unknown, ws = "ws-1") =>
  request(app()).patch(`/api/system-admin/workspaces/${ws}/background-cap`).send(body as object);

describe("PATCH /api/system-admin/workspaces/:workspaceId/background-cap", () => {
  beforeEach(() => {
    authState.admin = true;
    m.selectRows.value = [{ cap: null }];
    m.setSpy.mockClear();
    m.db.update.mockClear();
    m.auditMock.mockClear();
  });

  // protects=the override is written to nightly_background_cap and audited with old and new values;
  // fails_when=the column written changes, the audit action or its old/new metadata is dropped, or the envelope drifts;
  // no_claim=nothing about the real DB write (db is mocked) or how background-budget reads the override.
  it("sets the cap, audits old and new, and returns { success, data: { cap } }", async () => {
    m.selectRows.value = [{ cap: 1_000 }];
    const res = await patch({ cap: 50_000 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { cap: 50_000 } });
    expect(m.setSpy).toHaveBeenCalledWith(expect.objectContaining({ nightlyBackgroundCap: 50_000 }));
    expect(m.auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "workspace_background_cap_set",
        entityId: "ws-1",
        userId: "admin-1",
        metadata: { oldCap: 1_000, newCap: 50_000 },
      }),
    );
  });

  // protects=null clears the override back to the tier default;
  // fails_when=null is rejected or written as 0 instead of null;
  // no_claim=nothing about the tier default the budget falls back to.
  it("clears the cap with null", async () => {
    m.selectRows.value = [{ cap: 5_000 }];
    const res = await patch({ cap: null });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { cap: null } });
    expect(m.setSpy).toHaveBeenCalledWith(expect.objectContaining({ nightlyBackgroundCap: null }));
    expect(m.auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { oldCap: 5_000, newCap: null } }),
    );
  });

  // protects=only an integer >= 0 or null reaches the column;
  // fails_when=a negative, fractional, string or missing cap is accepted or written;
  // no_claim=nothing about upper bounds (none are enforced).
  it.each([
    ["negative", { cap: -1 }],
    ["non-integer", { cap: 1.5 }],
    ["string", { cap: "100" }],
    ["missing", {}],
  ])("returns 400 on a %s cap and writes nothing", async (_label, body) => {
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(m.db.update).not.toHaveBeenCalled();
    expect(m.auditMock).not.toHaveBeenCalled();
  });

  // protects=an unknown workspace id is a 404, not a silent no-op 200;
  // fails_when=the existence check is dropped;
  // no_claim=nothing about cross-workspace scoping (system admin is cross-workspace by design).
  it("returns 404 on an unknown workspace and writes nothing", async () => {
    m.selectRows.value = [];
    const res = await patch({ cap: 10 }, "missing-ws");
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(m.db.update).not.toHaveBeenCalled();
    expect(m.auditMock).not.toHaveBeenCalled();
  });

  // protects=the route sits behind requireSystemAdmin;
  // fails_when=the route is mounted before the router-level guard or on another router;
  // no_claim=nothing about requireSystemAdmin itself (mocked).
  it("is refused for non system admins", async () => {
    authState.admin = false;
    const res = await patch({ cap: 10 });
    expect(res.status).toBe(403);
    expect(m.db.update).not.toHaveBeenCalled();
  });
});
