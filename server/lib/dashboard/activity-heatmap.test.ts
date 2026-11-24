// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
// Bypass the vitest db-stub alias by using a path that does not literally
// match the alias keys ("../db" / "./db"). See vitest.config.ts comment.
import { db } from "../../../server/db";
import {
  workspaces,
  users,
  teams,
  plans,
  objectives,
  keyResults,
  krCheckins,
  auditLogs,
  strategicDecisions,
} from "../../../shared/schema";
import { eq, inArray } from "drizzle-orm";
import {
  getWorkspaceActivityHeatmap,
  binDailyToIntensity,
} from "./activity-heatmap";

// A throwaway workspace/owner per test run (randomUUID, not a fixed literal)
// so this suite owns its data and never collides with rows a sibling suite
// leaves on the shared dev DB (backlog.md #493).
const ws = randomUUID();
const ownerId = randomUUID();

async function cleanup() {
  // FK-respecting teardown.
  // kr_checkins has no workspace_id — scope via the keyResults that belong to
  // this workspace's plans/objectives. Cascade on plans would normally handle
  // this, but we delete explicitly so the test is robust even if a prior run
  // left orphans.
  const wsKrs = await db
    .select({ id: keyResults.id })
    .from(keyResults)
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .where(eq(plans.workspaceId, ws));
  const krIds = wsKrs.map((r) => r.id);
  if (krIds.length > 0) {
    await db.delete(krCheckins).where(inArray(krCheckins.keyResultId, krIds));
  }
  await db.delete(auditLogs).where(eq(auditLogs.workspaceId, ws));
  await db.delete(strategicDecisions).where(eq(strategicDecisions.workspaceId, ws));
  // plans → objectives → keyResults cascade; cleanup leftover plans here.
  await db.delete(plans).where(eq(plans.workspaceId, ws));
  await db.delete(teams).where(eq(teams.workspaceId, ws));
  await db.delete(workspaces).where(eq(workspaces.id, ws));
  await db.delete(users).where(eq(users.id, ownerId));
}

describe("binDailyToIntensity (pure)", () => {
  it("maps event counts to the 0..4 ladder per spec", () => {
    const counts = new Map<string, number>([
      ["d0", 0],
      ["d1", 1],
      ["d2", 2],
      ["d3", 3],
      ["d4", 4],
      ["d5", 6],
      ["d6", 7],
      ["d7", 100],
    ]);
    expect(
      binDailyToIntensity(counts, ["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7"])
    ).toEqual([0, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("treats missing day keys as 0", () => {
    expect(binDailyToIntensity(new Map(), ["a", "b", "c"])).toEqual([0, 0, 0]);
  });
});

describe("getWorkspaceActivityHeatmap", () => {
  beforeAll(async () => {
    await cleanup();
    await db.insert(users).values({
      id: ownerId,
      email: `owner-${ownerId.slice(0, 8)}@heatmap.test`,
      fullName: "Owner",
    });
    await db.insert(workspaces).values({
      id: ws,
      name: "W",
      slug: `w-heat-${ws.slice(0, 8)}`,
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it("returns 4 rows × 14 cells for empty workspace, all zero intensity", async () => {
    const out = await getWorkspaceActivityHeatmap(ws, 14);
    expect(out.rows.length).toBe(4);
    expect(out.rows.every((r) => r.cells.length === 14)).toBe(true);
    expect(out.rows.flatMap((r) => r.cells).every((v) => v === 0)).toBe(true);
    expect(out.rows.map((r) => r.name)).toEqual([
      "Strategy",
      "OKR check-ins",
      "PR merges",
      "Decisions",
    ]);
  });

  it("respects custom window length and produces N cells per row", async () => {
    const out = await getWorkspaceActivityHeatmap(ws, 7);
    expect(out.rows.every((r) => r.cells.length === 7)).toBe(true);
    // windowStart = 00:00:00 UTC on (today - 6); windowEnd = 23:59:59.999 UTC
    // on today. Floor-divided by a day that's exactly N-1 full days plus an
    // extra ~24h-1ms slice (rounds to N). Verify windowStart precedes
    // windowEnd and that the UTC date strings span exactly 7 days.
    expect(out.windowEnd.getTime()).toBeGreaterThan(out.windowStart.getTime());
    const startKey = out.windowStart.toISOString().slice(0, 10);
    const endKey = out.windowEnd.toISOString().slice(0, 10);
    const startMs = new Date(startKey + "T00:00:00.000Z").getTime();
    const endMs = new Date(endKey + "T00:00:00.000Z").getTime();
    const dayDiff = Math.round((endMs - startMs) / 86_400_000);
    expect(dayDiff).toBe(7 - 1);
  });

  it("bins daily counts to intensity 0-4 for Decisions", async () => {
    // Seed 7 decisions today so the bin hits the top of the ladder (>=7 → 4).
    const today = new Date();
    const rows = Array.from({ length: 7 }, (_, i) => ({
      id: randomUUID(),
      workspaceId: ws,
      title: `Decision ${i}`,
      decidedByUserId: ownerId,
      createdAt: today,
    }));
    await db.insert(strategicDecisions).values(rows);

    const out = await getWorkspaceActivityHeatmap(ws, 14);
    const decisionsRow = out.rows.find((r) => r.name === "Decisions")!;
    // The last cell corresponds to "today" in UTC. Even if the test runs
    // moments before midnight UTC, today's insert + today's bin land together
    // because we compute both via UTC.
    expect(decisionsRow.cells[decisionsRow.cells.length - 1]).toBe(4);
    // fails_when=the row's total is the bucket (4) and not the 7 events
    expect(decisionsRow.total).toBe(7);
    // No other row should have any non-zero cell.
    const otherRows = out.rows.filter((r) => r.name !== "Decisions");
    expect(otherRows.flatMap((r) => r.cells).every((v) => v === 0)).toBe(true);
  });

  it("bins a 23:30 UTC decision to its UTC day, even from a +03:00 process", async () => {
    const prevTz = process.env.TZ;
    process.env.TZ = "Asia/Amman";
    try {
      expect(new Date(2026, 0, 1, 12).getTimezoneOffset()).toBe(-180);
      // Yesterday 23:30 UTC. In Amman that is already today 02:30, so a
      // local-time binning would land it one cell too late.
      const now = new Date();
      const yesterdayLate = new Date(Date.UTC(
        now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 23, 30, 0,
      ));
      await db.insert(strategicDecisions).values({
        id: randomUUID(),
        workspaceId: ws,
        title: "Late decision",
        decidedByUserId: ownerId,
        createdAt: yesterdayLate,
      });

      const out = await getWorkspaceActivityHeatmap(ws, 14);
      const decisions = out.rows.find((r) => r.name === "Decisions")!;
      // cells[13] is today (UTC), cells[12] is yesterday (UTC).
      expect(decisions.cells[12]).toBeGreaterThan(0);
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });
});
