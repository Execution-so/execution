/**
 * Route tests for GET /api/workspaces/:workspaceId/signals
 * (Task 7 of External Signals Fabric — Layer 1).
 *
 * Mirrors dashboard.metric-trend.test.ts: mount the workspaces router with
 * auth + the storage helper mocked, so we exercise the flag gate and the
 * happy path in isolation without touching real auth or Postgres.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

const authState = { authed: true, member: true, admin: true, userId: "u-1", workspaceId: "ws-1" };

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
  requireAdmin: (_req: any, res: any, next: any) => {
    if (!authState.admin) return res.status(403).json({ error: "Admin required" });
    next();
  },
  requireOwner:  (_req: any, _res: any, next: any) => next(),
  // Layer 2 signal-link routes use requireEditor; include it so the router
  // module loads cleanly when workspaces.signals.test.ts mocks this module.
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
}));

// Mock the storage helper. Use vi.hoisted so the fn exists before vi.mock's
// hoisted factory runs. workspaces.ts pulls many named exports from ../storage;
// they are only invoked inside route handlers we don't exercise here, so a
// partial mock that defines getRecentWorkspaceSignals is sufficient.
const { getRecentWorkspaceSignals } = vi.hoisted(() => ({
  getRecentWorkspaceSignals: vi.fn(),
}));
vi.mock("../storage", () => ({
  getRecentWorkspaceSignals,
}));

import workspacesRouter from "./workspaces";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);
  return app;
}

beforeEach(() => {
  authState.authed = true;
  authState.member = true;
  authState.admin = true;
  vi.clearAllMocks();
});

afterEach(() => {
  delete process.env.PACE_SIGNAL_FABRIC_ENABLED;
});

describe("GET /api/workspaces/:workspaceId/signals", () => {
  // Was a 404. The Integrations page asks on every visit, so the default
  // (flag off) must not be a failed request: it says so and reads nothing.
  it("answers enabled: false with no rows, and reads nothing, when the signal fabric flag is OFF", async () => {
    delete process.env.PACE_SIGNAL_FABRIC_ENABLED;
    const res = await request(makeApp()).get("/api/workspaces/ws-1/signals?sinceDays=30");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, enabled: false, data: [] });
    expect(getRecentWorkspaceSignals).not.toHaveBeenCalled();
  });

  it("returns 200 with signals when the flag is ON", async () => {
    process.env.PACE_SIGNAL_FABRIC_ENABLED = "true";
    const rows = [
      { id: "s1", source: "notion", signalKey: "notion_pages_sampled", value: 42, unit: "pages", observedAt: "2026-05-30T00:00:00.000Z" },
      { id: "s2", source: "github", signalKey: "commits", value: 7, unit: null, observedAt: "2026-05-29T00:00:00.000Z" },
    ];
    getRecentWorkspaceSignals.mockResolvedValueOnce(rows);

    const res = await request(makeApp()).get("/api/workspaces/ws-1/signals?sinceDays=30");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(rows);
    expect(getRecentWorkspaceSignals).toHaveBeenCalledWith("ws-1", { sinceDays: 30, source: undefined });
  });

  it("returns a 500 house-style envelope when the storage helper throws", async () => {
    process.env.PACE_SIGNAL_FABRIC_ENABLED = "true";
    getRecentWorkspaceSignals.mockRejectedValueOnce(new Error("db down"));

    const res = await request(makeApp()).get("/api/workspaces/ws-1/signals?sinceDays=30");

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe("Failed to load signals");
  });
});
