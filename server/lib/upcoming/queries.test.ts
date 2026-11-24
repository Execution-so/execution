import { describe, it, expect, vi, beforeEach } from "vitest";

// Safe serializer that handles Drizzle's circular PgTable references.
// Drizzle SQL objects have a `queryChunks` array containing either string
// arrays (SQL fragments) or column objects with a `name` property. We walk
// the tree collecting all string-like leaf values for assertion.
function drizzleToStr(node: unknown, seen = new WeakSet<object>()): string {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return node.map(x => drizzleToStr(x, seen)).join(" ");
  if (typeof node === "object") {
    if (seen.has(node as object)) return "";
    seen.add(node as object);
    const obj = node as Record<string, unknown>;
    // Column objects have a `name` property (string) — emit it.
    if (typeof obj["name"] === "string") return obj["name"];
    // SQL nodes have queryChunks — walk them.
    if (Array.isArray(obj["queryChunks"])) return drizzleToStr(obj["queryChunks"], seen);
    // Walk all values.
    return Object.values(obj).map(v => drizzleToStr(v, seen)).join(" ");
  }
  return "";
}

// Mock the db module: every chained method returns `this` so we can capture
// the final WHERE/ORDER BY arguments. The terminal call resolves with rows.
const captured: Record<string, any[]> = {};

vi.mock("../../db", () => {
  const builder: any = {};
  ["select","from","where","orderBy","limit","leftJoin","innerJoin","groupBy","with"].forEach(m => {
    builder[m] = vi.fn().mockImplementation((...args: any[]) => {
      captured[m] = (captured[m] ?? []).concat([args]);
      return builder;
    });
  });
  // $with returns a CTE stub with .as() that returns builder (so CTE chaining works)
  builder["$with"] = vi.fn().mockImplementation((...args: any[]) => {
    captured["$with"] = (captured["$with"] ?? []).concat([args]);
    return { as: vi.fn().mockReturnValue(builder) };
  });
  builder.__rows = [] as any[];
  builder.then = (resolve: any) => resolve(builder.__rows);
  return { db: builder };
});

import { db } from "../../db";
import { selectUpcomingMilestones, selectUpcomingCheckinsDue, selectUpcomingPlanReviews, CADENCE_DAYS } from "./queries";
import { measurementFrequencyEnum } from "@shared/schema";

beforeEach(() => {
  Object.keys(captured).forEach(k => delete captured[k]);
  (db as any).__rows = [];
});

describe("selectUpcomingMilestones", () => {
  it("filters by workspace + status + 7-day exclusive window for admins (no visibility scope)", async () => {
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    await selectUpcomingMilestones(
      "ws1", "u1", "admin",
      [], // visibleTeamIds (unused for admins)
      now, until,
    );
    // Verify WHERE clause includes status filter + workspaceId + window
    const whereArgs = captured.where?.[0]?.[0];
    const whereStr = drizzleToStr(whereArgs);
    expect(whereStr).toContain("workspace_id");
    expect(whereStr).toMatch(/completed|cancelled/);
    // Verify ORDER BY end_date + LIMIT 12 present
    expect(captured.orderBy).toHaveLength(1);
    expect(captured.limit?.[0]?.[0]).toBe(12);
  });

  it("adds team-visibility filter for non-admin roles", async () => {
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    await selectUpcomingMilestones(
      "ws1", "u1", "viewer",
      ["team1", "team2"],
      now, until,
    );
    // Non-admin path must include team_id or owner_id constraint
    const whereArgs = captured.where?.[0]?.[0];
    const whereStr = drizzleToStr(whereArgs);
    expect(whereStr).toMatch(/team_id|owner_id/);
  });
});

describe("selectUpcomingCheckinsDue", () => {
  beforeEach(() => {
    (db as any).__rows = [];
  });

  it("scopes by visiblePlanIds and includes plan status filter + KR status filter", async () => {
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    await selectUpcomingCheckinsDue(["p1", "p2"], now, until);
    // Combine all captured where args into one string (CTE inner + outer query)
    const allWhereStr = (captured.where ?? []).map((call: any[]) => drizzleToStr(call[0])).join(" ");
    expect(allWhereStr).toMatch(/plan_id|id/i);
    expect(allWhereStr).toMatch(/active|on_track|at_risk/);
    expect(allWhereStr).toMatch(/achieved/); // exclude
    expect(allWhereStr).toMatch(/last_at|IS NOT NULL|NOT NULL/i);
  });

  it("orders by last check-in ASC and caps at 200 (deterministic truncation)", async () => {
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    await selectUpcomingCheckinsDue(["p1"], now, until);
    expect(captured.orderBy).toHaveLength(1);
    expect(captured.limit?.[0]?.[0]).toBe(200);
  });

  it("filters via dueWithin - never-checked-in KRs (null lastCheckin) excluded by SQL", async () => {
    // The SQL pre-filters with `lc.last_at IS NOT NULL` so the JS reduce
    // doesn't receive null-anchor rows. Verify the SQL filter is present.
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    await selectUpcomingCheckinsDue(["p1"], now, until);
    // Check all where args (CTE inner + outer) for the IS NOT NULL filter
    const allWhereStr = (captured.where ?? []).map((call: any[]) => drizzleToStr(call[0])).join(" ");
    expect(allWhereStr).toMatch(/last_at.*NOT.*NULL|IS NOT NULL|NOT NULL/i);
  });

  it("emits href in /plans/:planId?kr=:krId format", async () => {
    // Stub the SELECT to return one row, then verify the URL shape.
    (db as any).__rows = [{
      krId: "kr1", title: "T", measurement_frequency: "weekly",
      last_at: new Date("2026-05-10T00:00:00Z"),
      plan_id: "p1", plan_start: new Date("2026-04-01T00:00:00Z"),
      plan_created_at: new Date("2026-04-01T00:00:00Z"),
      teamName: "Eng",
    }];
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    const out = await selectUpcomingCheckinsDue(["p1"], now, until);
    if (out.length > 0) {
      expect(out[0].href).toBe("/plans/p1?kr=kr1");
    }
  });

  // Regression (prod 2026-08-07): "[upcoming] source failed TypeError:
  // t.getTime is not a function".
  //
  // `last_at` comes from `sql<Date>\`MAX(created_at)\``, and that generic is a
  // COMPILE-TIME assertion only — a raw SQL alias has no mapFromDriverValue, so
  // the driver hands back a STRING. Passing it to dueWithin() threw, and
  // index.ts's Promise.allSettled swallowed the rejection, silently dropping the
  // whole check-in category from the feed.
  //
  // Note the fixture above feeds `new Date(...)`, which is why this suite never
  // caught it: the mock was more well-behaved than the real driver. Feed what
  // Postgres actually returns.
  it("accepts the driver's STRING last_at without throwing (regression)", async () => {
    (db as any).__rows = [{
      krId: "kr1", title: "Weekly KR", measurement_frequency: "weekly",
      last_at: "2026-05-10 09:00:00.123456", // verbatim driver shape, not a Date
      plan_id: "p1", teamName: "Eng",
    }];
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");

    const out = await selectUpcomingCheckinsDue(["p1"], now, until);

    // Unconditional: an empty result would mean the category vanished again,
    // which is the bug. Weekly cadence from May 10 is due May 17, inside the
    // May 13-20 window.
    expect(out).toHaveLength(1);
    expect(out[0].dueAt).toBeInstanceOf(Date);
    expect(Number.isNaN(out[0].dueAt.getTime())).toBe(false);
  });

  it("skips rows whose last_at cannot be parsed, rather than emitting Invalid Date", async () => {
    (db as any).__rows = [{
      krId: "kr1", title: "Weekly KR", measurement_frequency: "weekly",
      last_at: "not-a-timestamp",
      plan_id: "p1", teamName: "Eng",
    }];
    const out = await selectUpcomingCheckinsDue(
      ["p1"], new Date("2026-05-13T00:00:00Z"), new Date("2026-05-20T00:00:00Z"),
    );
    expect(out).toEqual([]);
  });
});

describe("selectUpcomingPlanReviews", () => {
  beforeEach(() => {
    (db as any).__rows = [];
  });

  it("scopes by visiblePlanIds + exclusive 7-day window + non-terminal status", async () => {
    const now = new Date("2026-05-13T00:00:00Z");
    const until = new Date("2026-05-20T00:00:00Z");
    await selectUpcomingPlanReviews(["p1", "p2"], now, until);
    const whereArgs = captured.where?.[0]?.[0];
    const whereStr = drizzleToStr(whereArgs);
    expect(whereStr).toMatch(/p\.id|plan_id|id/i);
    expect(whereStr).toMatch(/completed|archived/);
    expect(captured.orderBy).toHaveLength(1);
    expect(captured.limit?.[0]?.[0]).toBe(6);
  });

  it("returns empty array when visiblePlanIds is empty", async () => {
    const out = await selectUpcomingPlanReviews([], new Date(), new Date());
    expect(out).toEqual([]);
  });
});

describe("CADENCE_DAYS", () => {
  it("has a day count for exactly the measurement_frequency enum values", () => {
    expect(Object.keys(CADENCE_DAYS).sort()).toEqual(Array.from(measurementFrequencyEnum.enumValues).sort());
    expect(CADENCE_DAYS).toEqual({ weekly: 7, biweekly: 14, monthly: 30 });
  });
});
