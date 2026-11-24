/**
 * Route tests for GET /api/workspaces/:workspaceId/dashboard/drift-trend
 * (Task 5 of dashboard-timeseries plan, spec §8.1).
 *
 * Mirrors the mock scaffolding in dashboard.csv.test.ts: mount the
 * workspaces router with auth + the storage helper mocked, so we exercise
 * routing, validation, auth gating, severity classification, delta math,
 * and the D1 all-null branch in isolation without touching real auth or
 * Postgres.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
});

vi.mock("@anthropic-ai/sdk", () => ({
  default: class { constructor(_o: unknown) {} },
}));

const authState = { authed: true, member: true, userId: "u-1", workspaceId: "ws-1" };

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!authState.authed) return res.status(401).json({ error: "Unauthorized" });
    req.user = { id: authState.userId };
    next();
  },
  requireWorkspace: (req: any, res: any, next: any) => {
    if (!authState.member) return res.status(403).json({ error: "Not a member" });
    req.workspaceId = req.params?.workspaceId ?? authState.workspaceId;
    next();
  },
  requireAdmin:  (_req: any, _res: any, next: any) => next(),
  requireOwner:  (_req: any, _res: any, next: any) => next(),
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
}));

// Mock the storage helper that drives both new endpoints.
// Use vi.hoisted so the fn is initialized before vi.mock's hoisted factory runs.
const { getDashboardMetricSeries } = vi.hoisted(() => ({
  getDashboardMetricSeries: vi.fn(),
}));
vi.mock("../lib/dashboard/metric-snapshot", () => ({
  getDashboardMetricSeries,
}));

import workspacesRouter from "./workspaces";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);
  return app;
}

function seriesRow(date: string, drift: number | null) {
  return {
    workspaceId: "ws-1",
    snapshotDate: date,
    driftScoreAvg: drift,
    velocityBlockersCount: 0,
    onTrackKrsCount: 0,
    shippedThisWeekCount: 0,
    computedAt: new Date(),
  };
}

beforeEach(() => {
  authState.authed = true;
  authState.member = true;
  vi.clearAllMocks();
});

describe("GET /api/workspaces/:workspaceId/dashboard/drift-trend", () => {
  it("returns 7d period mapped to 7 trailing days", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(
      [10, 20, 30, 40, 50, 60, 70].map((v, i) => seriesRow(`2026-05-0${i + 1}`, v))
    );
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.series).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(res.body.data.score).toBe(70);
    // 70 hits the HIGH threshold (>= 70) per severityFromScore in the route.
    // The plan's verbatim test asserted "MEDIUM" here, but that contradicts
    // the spec function — the second test ("classifies HIGH at score >= 70")
    // is the authoritative one. Fixed to HIGH to match the implementation.
    expect(res.body.data.severity).toBe("HIGH");
    expect(res.body.data.sampleCount).toBe(7);
    expect(getDashboardMetricSeries).toHaveBeenCalledWith("ws-1", 7);
  });

  it("classifies HIGH at score >= 70", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce([seriesRow("2026-05-01", 80)]);
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.body.data.severity).toBe("HIGH");
  });

  it("classifies LOW at score < 40", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce([seriesRow("2026-05-01", 20)]);
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.body.data.severity).toBe("LOW");
  });

  it("classifies MEDIUM at score in [40, 70)", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce([seriesRow("2026-05-01", 55)]);
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.body.data.severity).toBe("MEDIUM");
  });

  it("D1: all-null series returns score=null + severity=null + empty series", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(
      ["2026-05-01", "2026-05-02", "2026-05-03"].map((d) => seriesRow(d, null))
    );
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.body.data.series).toEqual([]);
    expect(res.body.data.score).toBeNull();
    expect(res.body.data.severity).toBeNull();
    expect(res.body.data.delta).toBe(0);
    expect(res.body.data.sampleCount).toBe(0);
  });

  it("includes non-null values in series; skips null entries", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce([
      seriesRow("2026-05-01", null),
      seriesRow("2026-05-02", 30),
      seriesRow("2026-05-03", null),
      seriesRow("2026-05-04", 60),
    ]);
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.body.data.series).toEqual([30, 60]);
    expect(res.body.data.sampleCount).toBe(2);
  });

  it("delta=0 when sampleCount < 2", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce([seriesRow("2026-05-01", 50)]);
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.body.data.delta).toBe(0);
  });

  it("computes delta as recent-half vs prior-half percentage", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(
      [10, 20, 40, 60].map((v, i) => seriesRow(`2026-05-0${i + 1}`, v))
    );
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    // prior=[10,20] avg=15, recent=[40,60] avg=50, delta=round((50-15)/15*100)=233
    expect(res.body.data.delta).toBe(233);
  });

  it("rejects invalid period with 400", async () => {
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=bogus");
    expect(res.status).toBe(400);
  });

  it("rejects missing period with 400", async () => {
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend");
    expect(res.status).toBe(400);
  });

  it("requires authentication", async () => {
    authState.authed = false;
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.status).toBe(401);
  });

  it("requires workspace membership", async () => {
    authState.member = false;
    const res = await request(makeApp()).get("/api/workspaces/ws-1/dashboard/drift-trend?period=7d");
    expect(res.status).toBe(403);
  });
});
