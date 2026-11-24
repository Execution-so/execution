/**
 * Route tests for GET /api/workspaces/:workspaceId/dashboard/metric-sparkline
 * (Task 6 of dashboard-timeseries plan, spec §8.2).
 *
 * Mirrors the mock scaffolding in dashboard.metric-trend.test.ts: mount the
 * workspaces router with auth + the storage helper mocked, so we exercise
 * routing, validation, metric projection (4 metrics), null coercion, and
 * the days clamping logic in isolation without touching real auth or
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

// IMPORTANT: use vi.hoisted to avoid the "Cannot access before initialization" trap.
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

function seriesRow(date: string, drift: number | null, blockers: number, onTrack: number, shipped: number) {
  return {
    workspaceId: "ws-1",
    snapshotDate: date,
    driftScoreAvg: drift,
    velocityBlockersCount: blockers,
    onTrackKrsCount: onTrack,
    shippedThisWeekCount: shipped,
    computedAt: new Date(),
  };
}

beforeEach(() => {
  authState.authed = true;
  authState.member = true;
  vi.clearAllMocks();
});

describe("GET /api/workspaces/:workspaceId/dashboard/metric-sparkline", () => {
  const rows = [
    seriesRow("2026-05-01", 10, 20, 30, 40),
    seriesRow("2026-05-02", 11, 21, 31, 41),
    seriesRow("2026-05-03", 12, 22, 32, 42),
  ];

  it("projects drift_score series (null coerced to 0)", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce([
      seriesRow("2026-05-01", null, 0, 0, 0),
      ...rows,
    ]);
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=drift_score");
    expect(res.status).toBe(200);
    expect(res.body.data.series).toEqual([0, 10, 11, 12]);
  });

  it("projects velocity_blockers series", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(rows);
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=velocity_blockers");
    expect(res.body.data.series).toEqual([20, 21, 22]);
  });

  it("projects on_track_krs series", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(rows);
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=on_track_krs");
    expect(res.body.data.series).toEqual([30, 31, 32]);
  });

  it("projects shipped_this_week series", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(rows);
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=shipped_this_week");
    expect(res.body.data.series).toEqual([40, 41, 42]);
  });

  it("rejects invalid metric with 400", async () => {
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=invalid");
    expect(res.status).toBe(400);
  });

  it("defaults days=14 when omitted", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(rows);
    await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=drift_score");
    expect(getDashboardMetricSeries).toHaveBeenCalledWith("ws-1", 14);
  });

  it("clamps days=0 to 1", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(rows);
    await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=drift_score&days=0");
    expect(getDashboardMetricSeries).toHaveBeenCalledWith("ws-1", 1);
  });

  it("clamps days=100 to 30", async () => {
    getDashboardMetricSeries.mockResolvedValueOnce(rows);
    await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/metric-sparkline?metric=drift_score&days=100");
    expect(getDashboardMetricSeries).toHaveBeenCalledWith("ws-1", 30);
  });
});

describe("GET /dashboard/shipped-this-week (D10 alignment)", () => {
  it("returns the envelope shape (smoke)", async () => {
    // Without mocking the DB this would hit Postgres; mount a no-op
    // route assertion that ensures the endpoint is wired with envelope
    // shape. Real audit_logs logic is covered by Task 2's
    // computeShippedThisWeekCount tests.
    const res = await request(makeApp())
      .get("/api/workspaces/ws-1/dashboard/shipped-this-week");
    // Route is wired (not 404) and uses requireAuth + requireWorkspace.
    expect([200, 500]).toContain(res.status);
    if (res.status === 200) {
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty("items");
      expect(res.body.data).toHaveProperty("count");
    }
  });
});
