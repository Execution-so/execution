/**
 * Route + pure-function tests for the KR check-ins CSV export (Task 13).
 *
 * Mirrors the pattern in dashboard.pace.test.ts: an Express app mounts ONLY
 * the dashboard router with auth + the underlying helper mocked, so we
 * exercise routing, validation, auth gating, headers, and CSV rendering
 * without touching real auth or Postgres.
 *
 * Two layers:
 *   1. Route layer — auth gating (401, 403), happy path (200 + CSV headers,
 *      correct filename, header row, body rows, RFC-4180 quoting for fields
 *      with embedded commas/quotes/newlines).
 *   2. Pure-function layer — `csvQuote` + `renderCheckinCsv` against
 *      fixture rows, exercising every edge case (empty rows, null-as-"",
 *      Date → ISO formatting).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// Set env vars before any module is imported. Mirrors dashboard.pace.test.ts.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET =
    "test-secret-at-least-32-chars-long-12345678";
});

// Anthropic SDK is constructed by ../lib/pace/dashboard-narrative/compute at
// import time when the route file is loaded; stub it the same way the sibling
// test file does.
vi.mock("@anthropic-ai/sdk", () => {
  return {
    default: class MockAnthropic {
      constructor(_opts: unknown) {}
    },
  };
});

// Mutable auth state — toggled per-test to exercise 401 / 403 branches.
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

vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
}));

// Stub all OTHER dashboard helpers to no-ops so the router can be imported
// without bringing in their real DB imports.
vi.mock("../lib/dashboard/setup-state", () => ({
  getWorkspaceSetupState: vi.fn(),
}));
vi.mock("../lib/dashboard/pace-nudges", () => ({
  getPaceNudges: vi.fn(),
}));
vi.mock("../lib/dashboard/activity-heatmap", () => ({
  getWorkspaceActivityHeatmap: vi.fn(),
}));
vi.mock("../lib/dashboard/strategy-commits", () => ({
  getStrategyCommits: vi.fn(),
}));
vi.mock("../lib/pace/dashboard-narrative/storage", () => ({
  getPaceNarrative: vi.fn(),
  upsertPaceNarrative: vi.fn(),
}));
vi.mock("../lib/pace/dashboard-narrative/compute", () => ({
  computeDashboardNarrative: vi.fn(),
}));
vi.mock("../lib/pace/dashboard-narrative/context-builder", () => ({
  buildWorkspaceContext: vi.fn(),
}));
vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>(
    "../storage",
  );
  return {
    ...actual,
    getWorkspaceMember: vi.fn(),
    getWorkspace: vi.fn(),
  };
});

// The helper under test — mocked at the route layer so we can drive
// different row shapes per test.
vi.mock("../lib/dashboard/checkins-export", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/dashboard/checkins-export")
  >("../lib/dashboard/checkins-export");
  return {
    ...actual,
    getWorkspaceCheckinExportRows: vi.fn(),
    // renderCheckinCsv + csvQuote are pure — use the real impls so the
    // route tests assert against the same logic the prod handler runs.
    renderCheckinCsv: actual.renderCheckinCsv,
    csvQuote: actual.csvQuote,
    CHECKIN_CSV_HEADER: actual.CHECKIN_CSV_HEADER,
  };
});

import dashboardRouter from "./dashboard";
import {
  getWorkspaceCheckinExportRows,
  renderCheckinCsv,
  csvQuote,
  CHECKIN_CSV_HEADER,
  type CheckinExportRow,
} from "../lib/dashboard/checkins-export";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspaces", dashboardRouter);
  return app;
}

beforeEach(() => {
  authState.authed = true;
  authState.member = true;
  authState.userId = "u-1";
  authState.workspaceId = "ws-1";
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Route-layer tests
// ---------------------------------------------------------------------------

describe("GET /api/workspaces/:workspaceId/dashboard/kr-checkins.csv", () => {
  it("returns 200 with CSV headers, filename, and one body row per check-in", async () => {
    const rows: CheckinExportRow[] = [
      {
        krTitle: "Reduce churn",
        teamName: "Growth",
        ownerName: "Jane Doe",
        value: "0.05",
        target: "0.03",
        status: "on_track",
        when: new Date("2026-05-10T12:00:00Z"),
      },
      {
        krTitle: "Activate 100 trial users",
        teamName: "Company",
        ownerName: "Sam Patel",
        value: "42",
        target: "100",
        status: "at_risk",
        when: new Date("2026-05-09T08:00:00Z"),
      },
    ];
    (getWorkspaceCheckinExportRows as any).mockResolvedValue(rows);

    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/kr-checkins.csv",
    );
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.headers["content-disposition"]).toMatch(
      /attachment; filename="kr-checkins-ws-1-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const lines = res.text.split("\n");
    expect(lines[0]).toBe(CHECKIN_CSV_HEADER);
    expect(lines).toHaveLength(3); // header + 2 rows
    expect(lines[1]).toBe(
      "Reduce churn,Growth,Jane Doe,0.05,0.03,on_track,2026-05-10T12:00:00.000Z",
    );
    expect(lines[2]).toBe(
      "Activate 100 trial users,Company,Sam Patel,42,100,at_risk,2026-05-09T08:00:00.000Z",
    );
    // Verify the helper was invoked with the workspace from the URL.
    expect(
      (getWorkspaceCheckinExportRows as any).mock.calls[0][0],
    ).toBe("ws-1");
  });

  it("returns 200 with only the header row when the workspace has no check-ins", async () => {
    (getWorkspaceCheckinExportRows as any).mockResolvedValue([]);

    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/kr-checkins.csv",
    );
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.text).toBe(CHECKIN_CSV_HEADER);
  });

  it("RFC-4180 quotes values containing commas, double-quotes, or newlines", async () => {
    const rows: CheckinExportRow[] = [
      {
        krTitle: `Improve "user, retention"`, // both comma + quote
        teamName: "Customer, Success",
        ownerName: "Line\nBreaker",
        value: "1",
        target: "2",
        status: "on_track",
        when: new Date("2026-05-11T00:00:00Z"),
      },
    ];
    (getWorkspaceCheckinExportRows as any).mockResolvedValue(rows);

    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/kr-checkins.csv",
    );
    expect(res.status).toBe(200);
    // Body row 1 (header is line[0]).
    const bodyLine = res.text.split("\n").slice(1).join("\n");
    expect(bodyLine).toContain(`"Improve ""user, retention"""`);
    expect(bodyLine).toContain(`"Customer, Success"`);
    expect(bodyLine).toContain(`"Line\nBreaker"`);
  });

  it("returns 401 when unauthenticated", async () => {
    authState.authed = false;
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/kr-checkins.csv",
    );
    expect(res.status).toBe(401);
    expect(getWorkspaceCheckinExportRows).not.toHaveBeenCalled();
  });

  it("returns 403 when not a workspace member", async () => {
    authState.member = false;
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/kr-checkins.csv",
    );
    expect(res.status).toBe(403);
    expect(getWorkspaceCheckinExportRows).not.toHaveBeenCalled();
  });

  it("returns 500 with JSON envelope when the helper throws", async () => {
    (getWorkspaceCheckinExportRows as any).mockRejectedValue(
      new Error("db down"),
    );
    const res = await request(makeApp()).get(
      "/api/workspaces/ws-1/dashboard/kr-checkins.csv",
    );
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toMatch(/Failed to export/i);
  });
});

// ---------------------------------------------------------------------------
// Pure-function tests
// ---------------------------------------------------------------------------

describe("csvQuote", () => {
  it("returns the bare string when no special characters are present", () => {
    expect(csvQuote("hello")).toBe("hello");
    expect(csvQuote("")).toBe("");
    expect(csvQuote("on_track")).toBe("on_track");
  });

  it("wraps in quotes when the field contains a comma", () => {
    expect(csvQuote("a,b")).toBe('"a,b"');
  });

  it("wraps and doubles internal double quotes", () => {
    expect(csvQuote('he said "hi"')).toBe('"he said ""hi"""');
  });

  it("wraps when the field contains a newline or CR", () => {
    expect(csvQuote("line1\nline2")).toBe('"line1\nline2"');
    expect(csvQuote("line1\rline2")).toBe('"line1\rline2"');
  });
});

describe("renderCheckinCsv", () => {
  it("returns just the header for an empty row list", () => {
    expect(renderCheckinCsv([])).toBe(CHECKIN_CSV_HEADER);
  });

  it("renders one body line per row, comma-separated, newline-terminated", () => {
    const out = renderCheckinCsv([
      {
        krTitle: "KR1",
        teamName: "T1",
        ownerName: "O1",
        value: "5",
        target: "10",
        status: "on_track",
        when: new Date("2026-01-02T03:04:05Z"),
      },
    ]);
    expect(out).toBe(
      `${CHECKIN_CSV_HEADER}\nKR1,T1,O1,5,10,on_track,2026-01-02T03:04:05.000Z`,
    );
  });

  it("formats `when` via toISOString() when it's a Date", () => {
    const out = renderCheckinCsv([
      {
        krTitle: "x",
        teamName: "Company",
        ownerName: "Unassigned",
        value: "",
        target: "",
        status: "",
        when: new Date("2025-12-31T23:59:59Z"),
      },
    ]);
    expect(out.split("\n")[1].endsWith("2025-12-31T23:59:59.000Z")).toBe(true);
  });
});
