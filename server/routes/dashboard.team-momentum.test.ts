/**
 * Route tests for GET /api/workspaces/:workspaceId/teams/:teamId/momentum
 * Tasks 14-16 of the teammates-rail-momentum plan.
 *
 * Harness pattern mirrors dashboard.upcoming.test.ts: mount the
 * workspaces router (where the route lives), mock auth middleware
 * and the compute function, exercise routing + validation + error mapping.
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
const { computeTeamMomentum } = vi.hoisted(() => ({
  computeTeamMomentum: vi.fn(),
}));
vi.mock("../lib/dashboard/team-momentum", () => ({
  computeTeamMomentum,
}));

// TeamAccessError must match the real class shape (instanceof check in the route).
const { TeamAccessError } = vi.hoisted(() => {
  class TeamAccessError extends Error {
    constructor(public readonly code: string) {
      super(code);
      this.name = "TeamAccessError";
    }
  }
  return { TeamAccessError };
});
vi.mock("../lib/teams/team-access", () => ({
  TeamAccessError,
}));

import workspacesRouter from "./workspaces";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);
  return app;
}

const MOCK_RESULT = {
  mates: [
    {
      id: "u2",
      name: "Alice",
      avatarUrl: null,
      score: 75,
      isOnTrack: true,
      trend: "up" as const,
      badge: null,
      topActivity: "check_in" as const,
    },
  ],
  totalCount: 2,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/workspaces/:workspaceId/teams/:teamId/momentum", () => {
  it("200: returns envelope { success, data: { mates, totalCount } }", async () => {
    computeTeamMomentum.mockResolvedValue(MOCK_RESULT);
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d"
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      data: {
        mates: expect.any(Array),
        totalCount: expect.any(Number),
      },
    });
    expect(computeTeamMomentum).toHaveBeenCalledWith(
      "ws1",
      "t1",
      "u1",
      "admin",
      { limit: 8 },
    );
  });

  it("400: rejects period other than 7d", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=14d"
    );
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("400: rejects limit > 24", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d&limit=50"
    );
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("400: rejects limit < 1", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d&limit=0"
    );
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("403: maps TeamAccessError(FORBIDDEN) to 403", async () => {
    computeTeamMomentum.mockRejectedValue(new TeamAccessError("FORBIDDEN"));
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d"
    );
    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it("404: maps TeamAccessError(NOT_FOUND_IN_WORKSPACE) to 404", async () => {
    computeTeamMomentum.mockRejectedValue(
      new TeamAccessError("NOT_FOUND_IN_WORKSPACE")
    );
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d"
    );
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it("500: unexpected errors return 500", async () => {
    computeTeamMomentum.mockRejectedValue(new Error("db down"));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d"
    );
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    consoleErr.mockRestore();
  });

  it("200: uses custom limit when provided", async () => {
    computeTeamMomentum.mockResolvedValue({ mates: [], totalCount: 0 });
    const res = await request(makeApp()).get(
      "/api/workspaces/ws1/teams/t1/momentum?period=7d&limit=12"
    );
    expect(res.status).toBe(200);
    expect(computeTeamMomentum).toHaveBeenCalledWith(
      "ws1",
      "t1",
      "u1",
      "admin",
      { limit: 12 },
    );
  });
});
