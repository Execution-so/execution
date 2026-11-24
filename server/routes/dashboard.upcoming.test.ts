/**
 * Route tests for GET /api/workspaces/:workspaceId/dashboard/upcoming
 * (Task 8 of upcoming-card plan).
 *
 * Mirrors the mock scaffolding in dashboard.metric-trend.test.ts.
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
  requireAdmin:  (_req: any, _res: any, next: any) => next(),
  requireOwner:  (_req: any, _res: any, next: any) => next(),
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
}));

// Use vi.hoisted so the fn is initialized before vi.mock's hoisted factory runs.
const { getWorkspaceUpcoming } = vi.hoisted(() => ({
  getWorkspaceUpcoming: vi.fn(),
}));
vi.mock("../lib/upcoming", () => ({
  getWorkspaceUpcoming,
}));

import workspacesRouter from "./workspaces";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/workspaces/:workspaceId/dashboard/upcoming", () => {
  it("200: returns envelope { success, data: { items, count } }", async () => {
    getWorkspaceUpcoming.mockResolvedValue([
      { id: "i1", title: "M1", type: "milestone", when: "Tomorrow", href: "/initiatives/i1" },
    ]);
    const res = await request(makeApp()).get("/api/workspaces/ws1/dashboard/upcoming");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { items: expect.any(Array), count: 1 },
    });
  });

  it("200: empty when no upcoming items", async () => {
    getWorkspaceUpcoming.mockResolvedValue([]);
    const res = await request(makeApp()).get("/api/workspaces/ws1/dashboard/upcoming");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ items: [], count: 0 });
  });

  it("500: orchestrator throws synchronously", async () => {
    getWorkspaceUpcoming.mockRejectedValue(new Error("db down"));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(makeApp()).get("/api/workspaces/ws1/dashboard/upcoming");
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    consoleErr.mockRestore();
  });
});
