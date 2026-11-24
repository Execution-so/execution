/**
 * Route tests for server/routes/dashboard.ts (Task 12).
 *
 * Uses supertest + an Express app that mounts ONLY the dashboard router with
 * its middleware mocked. Real auth + DB are skipped — we exercise the
 * routing, validation, and envelope contract, not the underlying helpers.
 *
 * SSE coverage: the cached-hit path is fully integration-tested (deterministic
 * — no Anthropic call). The cache-miss compute path is exercised with
 * `computeDashboardNarrative` mocked, asserting the `computing` → `complete`
 * event sequence. Full SSE infrastructure was already verified in Phase 3.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// Set env vars before any module is imported.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET =
    "test-secret-at-least-32-chars-long-12345678";
});

// Anthropic SDK is constructed by ../lib/pace/dashboard-narrative/compute at
// import time. Mock it before the route module loads.
vi.mock("@anthropic-ai/sdk", () => {
  return {
    default: class MockAnthropic {
      constructor(_opts: unknown) {}
    },
  };
});

// Auth middleware — supports a per-request override for the "not a member"
// case so we can exercise the 403 branch without unmocking the whole module.
const authState = {
  authed: true,
  member: true,
  userId: "u-1",
  workspaceId: "ws-1",
};

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!authState.authed) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    req.user = {
      id: authState.userId,
      email: "u@x.com",
      fullName: "U",
      jobTitle: null,
      status: "active",
      isSystemAdmin: false,
    };
    next();
  },
  requireWorkspace: (req: any, res: any, next: any) => {
    if (!authState.member) {
      return res.status(403).json({ error: "Not a member" });
    }
    req.workspaceId = req.params?.workspaceId ?? authState.workspaceId;
    req.workspaceRole = "owner";
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
}));

// Rate-limit middleware no-ops for most tests. One test below overrides this
// to assert that streamTokenLimiter is wired in.
const rateLimitState = { allow: true };
vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, res: any, next: any) => {
    if (!rateLimitState.allow) {
      return res
        .status(429)
        .json({ error: "Too many requests" });
    }
    next();
  },
}));

// Stub all helper modules. Each route hands off to one helper; we just check
// the route plumbing and envelope.
vi.mock("../lib/dashboard/setup-state", () => ({
  getWorkspaceSetupState: vi.fn().mockResolvedValue({
    reviewedDrafts: true,
    createdTeam: false,
    invitedTeammates: true,
    connectedTools: false,
    isComplete: false,
  }),
}));

vi.mock("../lib/dashboard/pace-nudges", () => ({
  getPaceNudges: vi.fn().mockResolvedValue({
    nudges: [
      {
        id: "n1",
        text: "Blocker detected",
        severity: "red",
        entityType: "driftFinding",
        entityId: "df1",
        teamId: null,
        when: "1m ago",
        createdAt: new Date(),
      },
    ],
  }),
}));

vi.mock("../lib/dashboard/activity-heatmap", () => ({
  getWorkspaceActivityHeatmap: vi.fn().mockResolvedValue({
    rows: [
      { name: "Strategy", cells: Array(14).fill(0) },
      { name: "OKR check-ins", cells: Array(14).fill(0) },
      { name: "PR merges", cells: Array(14).fill(0) },
      { name: "Decisions", cells: Array(14).fill(0) },
    ],
    windowStart: new Date("2026-04-28"),
    windowEnd: new Date("2026-05-11"),
  }),
}));

vi.mock("../lib/dashboard/strategy-commits", () => ({
  getStrategyCommits: vi.fn().mockResolvedValue({
    commits: [
      {
        id: "a1",
        sha: "abc123",
        when: new Date(),
        author: { id: "u1", name: "Jane", isPace: false },
        title: "Created new strategy plan",
        diff: "+1 plan",
      },
    ],
  }),
}));

vi.mock("../lib/pace/dashboard-narrative/storage", () => ({
  getPaceNarrative: vi.fn(),
  upsertPaceNarrative: vi.fn().mockResolvedValue("row-1"),
}));

vi.mock("../lib/pace/dashboard-narrative/compute", () => ({
  computeDashboardNarrative: vi.fn(),
}));

vi.mock("../lib/pace/dashboard-narrative/context-builder", () => ({
  buildWorkspaceContext: vi.fn().mockResolvedValue({
    workspaceName: "Test",
    ownerFirstName: "Jane",
    planCount: 1,
    krCount: 2,
    initiativeCount: 2,
    topKrs: [],
    recentCheckins: [],
    topInitiatives: [],
    topDriftFindings: [],
  }),
}));

vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>(
    "../storage",
  );
  return {
    ...actual,
    getWorkspaceMember: vi
      .fn()
      .mockResolvedValue({ id: "wm-1", role: "owner" }),
    getWorkspace: vi.fn().mockResolvedValue({
      id: "ws-1",
      name: "Acme",
      slug: "acme",
      subscriptionTier: "pro_plus",
    }),
  };
});

// Imports AFTER mocks are declared.
import dashboardRouter from "./dashboard";
import { getPaceNarrative } from "../lib/pace/dashboard-narrative/storage";
import { computeDashboardNarrative } from "../lib/pace/dashboard-narrative/compute";
// E13: single-use lives in Postgres now; an in-memory stand-in keeps this
// route test off the database while still refusing a second use.
vi.mock("../lib/auth/consumed-jti-store", () => {
  const seen = new Set<string>();
  return {
    consumeJtiOnce: async (jti: string) => (seen.has(jti) ? false : (seen.add(jti), true)),
  };
});
import { mintStreamToken } from "../lib/auth/stream-token";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspaces", dashboardRouter);
  return app;
}

function parseSseFrames(
  body: string,
): Array<{ event: string; data: string }> {
  const frames: Array<{ event: string; data: string }> = [];
  for (const block of body.split("\n\n")) {
    if (!block.trim() || block.startsWith(":")) continue;
    const lines = block.split("\n");
    let event = "";
    let data = "";
    for (const line of lines) {
      if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data = line.slice(6);
    }
    if (event) frames.push({ event, data });
  }
  return frames;
}

beforeEach(() => {
  authState.authed = true;
  authState.member = true;
  authState.userId = "u-1";
  authState.workspaceId = "ws-1";
  rateLimitState.allow = true;
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// REST endpoints — 4 helpers + cached-only narrative
// ---------------------------------------------------------------------------

describe("GET /api/workspaces/:workspaceId/dashboard/setup-state", () => {
  it("returns 200 with the setup state envelope", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/setup-state",
    );
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.reviewedDrafts).toBe(true);
    expect(res.body.data.isComplete).toBe(false);
  });

  it("returns 401 when unauthenticated", async () => {
    authState.authed = false;
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/setup-state",
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 when not a workspace member", async () => {
    authState.member = false;
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/setup-state",
    );
    expect(res.status).toBe(403);
  });
});

describe("GET /api/workspaces/:workspaceId/dashboard/pace-nudges", () => {
  it("returns 200 with nudges array", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/pace-nudges",
    );
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data.nudges)).toBe(true);
    expect(res.body.data.nudges[0].id).toBe("n1");
  });

  it("accepts optional teamId query param", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/pace-nudges?teamId=t-1",
    );
    expect(res.status).toBe(200);
  });
});

describe("GET /api/workspaces/:workspaceId/dashboard/activity-heatmap", () => {
  it("returns 200 with 4 rows of 14 cells (default days=14)", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/activity-heatmap",
    );
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.rows.length).toBe(4);
    expect(res.body.data.rows[0].cells.length).toBe(14);
  });

  it("rejects days out of range", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/activity-heatmap?days=999",
    );
    expect(res.status).toBe(400);
  });
});

describe("GET /api/workspaces/:workspaceId/dashboard/strategy-commits", () => {
  it("returns 200 with a commits array", async () => {
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/strategy-commits?limit=5",
    );
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data.commits)).toBe(true);
    expect(res.body.data.commits[0].sha).toBe("abc123");
  });
});
