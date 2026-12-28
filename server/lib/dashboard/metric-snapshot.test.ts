// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach, vi } from "vitest";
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
  initiatives,
  driftFindings,
  auditLogs,
  dashboardMetricSnapshots,
} from "../../../shared/schema";
import { eq } from "drizzle-orm";
import {
  computeDriftScoreAvg,
  computeVelocityBlockersCount,
  computeOnTrackKrsCount,
  computeShippedThisWeekCount,
  computeAndUpsertSnapshot,
  runMetricSnapshotJob,
  pruneOldMetricSnapshots,
} from "./metric-snapshot";
import * as metricSnapshot from "./metric-snapshot";
import * as storage from "../../../server/storage";

const ws = "ws-test-metric-compute";
const ownerId = "u-test-metric-owner";
const teamId = "t-test-metric";
const planId = "p-test-metric";
const objId = "o-test-metric";

async function cleanup() {
  await db.delete(dashboardMetricSnapshots).where(eq(dashboardMetricSnapshots.workspaceId, ws));
  await db.delete(driftFindings).where(eq(driftFindings.workspaceId, ws));
  await db.delete(auditLogs).where(eq(auditLogs.workspaceId, ws));
  await db.delete(initiatives).where(eq(initiatives.workspaceId, ws));
  // keyResults + objectives cascade via plans.
  await db.delete(plans).where(eq(plans.workspaceId, ws));
  await db.delete(teams).where(eq(teams.workspaceId, ws));
  await db.delete(workspaces).where(eq(workspaces.id, ws));
  await db.delete(users).where(eq(users.id, ownerId));
}

async function seedBaseline() {
  // CRITICAL: insert user before workspace because workspaces.ownerId FK.
  await db.insert(users).values({
    id: ownerId, email: "metric@test.dev", fullName: "Metric Test",
  }).onConflictDoNothing();
  await db.insert(workspaces).values({
    id: ws, name: "WS", slug: "ws-metric", ownerId, subscriptionTier: "pro_plus", plan: "pro_plus",
  }).onConflictDoNothing();
  await db.insert(teams).values({
    id: teamId, workspaceId: ws, name: "Team", isDefault: true,
  }).onConflictDoNothing();
  await db.insert(plans).values({
    id: planId, workspaceId: ws, teamId, name: "Plan", ownerId,
    timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31",
  }).onConflictDoNothing();
  await db.insert(objectives).values({
    id: objId, planId, title: "Obj", ownerId, orderIndex: 0,
  }).onConflictDoNothing();
}

beforeEach(async () => {
  await cleanup();
  await seedBaseline();
});

describe("computeDriftScoreAvg (SQL agg)", () => {
  it("returns null when no open findings exist", async () => {
    expect(await computeDriftScoreAvg(ws)).toBeNull();
  });

  it("averages driftScore across open findings; excludes resolved + snoozed", async () => {
    await db.insert(driftFindings).values([
      { workspaceId: ws, signalType: "composite", driftScore: "40", severity: "medium", signalBreakdown: {}, claim: "c1", periodStart: "2026-05-01", periodEnd: "2026-05-08", status: "new" },
      { workspaceId: ws, signalType: "composite", driftScore: "80", severity: "high",   signalBreakdown: {}, claim: "c2", periodStart: "2026-05-08", periodEnd: "2026-05-15", status: "new" },
      { workspaceId: ws, signalType: "composite", driftScore: "100", severity: "high",  signalBreakdown: {}, claim: "c3", periodStart: "2026-05-15", periodEnd: "2026-05-22", status: "resolved" },
      { workspaceId: ws, signalType: "composite", driftScore: "90", severity: "high",   signalBreakdown: {}, claim: "c4", periodStart: "2026-05-22", periodEnd: "2026-05-29", status: "snoozed" },
    ]);
    expect(await computeDriftScoreAvg(ws)).toBe(60); // (40+80)/2 rounded
  });

  // C8 (codex): customer_signal findings carry driftScore with different semantics
  // and must NOT be averaged into the composite health metric.
  it("C8: excludes customer_signal findings from the average (composite-only avg)", async () => {
    await db.insert(driftFindings).values([
      // One composite open finding — score 50.
      { workspaceId: ws, signalType: "composite", driftScore: "50", severity: "medium", signalBreakdown: {}, claim: "cs-c1", periodStart: "2026-05-01", periodEnd: "2026-05-08", status: "new" },
      // One customer_signal open finding — score 100, different semantics. Must NOT shift avg.
      { workspaceId: ws, signalType: "customer_signal", driftScore: "100", severity: "high", signalBreakdown: {}, claim: "cs-c2", periodStart: "2026-05-01", periodEnd: "2026-05-08", status: "new" },
    ]);
    // Composite-only average = 50 (not (50+100)/2 = 75).
    expect(await computeDriftScoreAvg(ws)).toBe(50);
  });
});

describe("computeVelocityBlockersCount", () => {
  it("counts blocked + overdue, excludes completed/cancelled", async () => {
    // Schema note: initiatives has no `targetDate` — uses `endDate` (NOT NULL).
    // We use `endDate` as the "overdue" criterion, matching overdue-initiatives.ts.
    await db.insert(initiatives).values([
      { id: "i1", workspaceId: ws, title: "blocked",   status: "blocked",     ownerId, teamId, startDate: "2026-01-01", endDate: "2026-12-01" },
      { id: "i2", workspaceId: ws, title: "overdue",   status: "in_progress", ownerId, teamId, startDate: "2026-01-01", endDate: "2026-04-01" },
      { id: "i3", workspaceId: ws, title: "on-time",   status: "in_progress", ownerId, teamId, startDate: "2026-01-01", endDate: "2099-12-01" },
      { id: "i4", workspaceId: ws, title: "completed", status: "completed",   ownerId, teamId, startDate: "2026-01-01", endDate: "2026-01-01" },
      { id: "i5", workspaceId: ws, title: "cancelled", status: "cancelled",   ownerId, teamId, startDate: "2026-01-01", endDate: "2026-01-01" },
    ]);
    expect(await computeVelocityBlockersCount(ws)).toBe(2); // i1 + i2
  });
});

describe("computeOnTrackKrsCount", () => {
  it("counts KRs with status on_track or achieved (workspace-scoped via objectives→plans)", async () => {
    await db.insert(keyResults).values([
      { id: "k1", objectiveId: objId, title: "k1", ownerId, baseline: "0", target: "100", status: "on_track" },
      { id: "k2", objectiveId: objId, title: "k2", ownerId, baseline: "0", target: "100", status: "achieved" },
      { id: "k3", objectiveId: objId, title: "k3", ownerId, baseline: "0", target: "100", status: "at_risk" },
      { id: "k4", objectiveId: objId, title: "k4", ownerId, baseline: "0", target: "100", status: "not_started" },
    ]);
    expect(await computeOnTrackKrsCount(ws)).toBe(2);
  });
});

describe("computeShippedThisWeekCount (audit_logs source)", () => {
  it("counts initiatives whose audit_log shows status->completed in trailing 7d", async () => {
    await db.insert(initiatives).values([
      { id: "is1", workspaceId: ws, title: "fresh-completed", status: "completed",  ownerId, teamId, startDate: "2026-01-01", endDate: "2026-06-01" },
      { id: "is2", workspaceId: ws, title: "old-completed",   status: "completed",  ownerId, teamId, startDate: "2026-01-01", endDate: "2026-06-01" },
      { id: "is3", workspaceId: ws, title: "in-progress",     status: "in_progress",ownerId, teamId, startDate: "2026-01-01", endDate: "2026-06-01" },
    ]);
    const now = new Date();
    const within = new Date(now.getTime() - 3 * 86400_000);
    const outside = new Date(now.getTime() - 10 * 86400_000);
    await db.insert(auditLogs).values([
      // is1 marked completed 3d ago — counts.
      { workspaceId: ws, userId: ownerId, action: "initiative_updated", entityType: "initiative", entityId: "is1", metadata: { status: "completed" }, createdAt: within },
      // is2 marked completed 10d ago — excluded.
      { workspaceId: ws, userId: ownerId, action: "initiative_updated", entityType: "initiative", entityId: "is2", metadata: { status: "completed" }, createdAt: outside },
      // is3 updated 3d ago but not to status=completed — excluded.
      { workspaceId: ws, userId: ownerId, action: "initiative_updated", entityType: "initiative", entityId: "is3", metadata: { title: "renamed" }, createdAt: within },
    ]);
    expect(await computeShippedThisWeekCount(ws)).toBe(1);
  });

  it("returns 0 when no qualifying audit_logs exist", async () => {
    expect(await computeShippedThisWeekCount(ws)).toBe(0);
  });

  it("deduplicates when the same initiative has multiple status->completed logs within 7d", async () => {
    await db.insert(initiatives).values([
      { id: "is_dup", workspaceId: ws, title: "multi-log", status: "completed", ownerId, teamId, startDate: "2026-01-01", endDate: "2026-06-01" },
    ]);
    const within1 = new Date(Date.now() - 3 * 86400_000);
    const within2 = new Date(Date.now() - 1 * 86400_000);
    await db.insert(auditLogs).values([
      { workspaceId: ws, userId: ownerId, action: "initiative_updated", entityType: "initiative", entityId: "is_dup", metadata: { status: "completed" }, createdAt: within1 },
      { workspaceId: ws, userId: ownerId, action: "initiative_updated", entityType: "initiative", entityId: "is_dup", metadata: { status: "completed" }, createdAt: within2 },
    ]);
    expect(await computeShippedThisWeekCount(ws)).toBe(1);
  });
});

describe("computeAndUpsertSnapshot", () => {
  it("writes a row with all 4 metrics computed", async () => {
    const row = await computeAndUpsertSnapshot(ws);
    expect(row.workspaceId).toBe(ws);
    expect(row.driftScoreAvg).toBeNull();
    expect(row.velocityBlockersCount).toBe(0);
    expect(row.onTrackKrsCount).toBe(0);
    expect(row.shippedThisWeekCount).toBe(0);
  });

  it("is idempotent within the same UTC day (no duplicate rows)", async () => {
    await computeAndUpsertSnapshot(ws);
    await computeAndUpsertSnapshot(ws);
    const rows = await db
      .select()
      .from(dashboardMetricSnapshots)
      .where(eq(dashboardMetricSnapshots.workspaceId, ws));
    expect(rows).toHaveLength(1);
  });

  it("isolates per-metric failures — one compute throws, snapshot row still written with fallback", async () => {
    // Spy on computeDriftScoreAvg to throw.
    const spy = vi.spyOn(metricSnapshot, "computeDriftScoreAvg").mockRejectedValueOnce(new Error("simulated"));
    const row = await computeAndUpsertSnapshot(ws);
    expect(row.driftScoreAvg).toBeNull();       // fallback for drift
    expect(row.velocityBlockersCount).toBe(0);  // other metrics still computed
    expect(row.onTrackKrsCount).toBe(0);
    expect(row.shippedThisWeekCount).toBe(0);
    spy.mockRestore();
  });
});

describe("runMetricSnapshotJob", () => {
  it("iterates active workspaces and writes a snapshot per workspace", async () => {
    // Mock getAllActiveWorkspaces to return ONLY our test workspace so the
    // job doesn't pollute unrelated workspaces in shared dev DB.
    vi.spyOn(storage, "getAllActiveWorkspaces").mockResolvedValueOnce([
      { id: ws, name: "WS" } as any,
    ]);
    await expect(runMetricSnapshotJob()).resolves.toBeUndefined();
    const rows = await db
      .select()
      .from(dashboardMetricSnapshots)
      .where(eq(dashboardMetricSnapshots.workspaceId, ws));
    expect(rows).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("continues on per-workspace failure", async () => {
    vi.spyOn(storage, "getAllActiveWorkspaces").mockResolvedValueOnce([
      { id: "ws-does-not-exist", name: "Bogus" } as any, // FK will fail
      { id: ws, name: "WS" } as any,
    ]);
    await expect(runMetricSnapshotJob()).resolves.toBeUndefined();
    const rows = await db
      .select()
      .from(dashboardMetricSnapshots)
      .where(eq(dashboardMetricSnapshots.workspaceId, ws));
    expect(rows).toHaveLength(1);
    vi.restoreAllMocks();
  });
});

describe("pruneOldMetricSnapshots", () => {
  // The 365d retention floor + the date math in the prune are best-tested by
  // seeding rows with explicit snapshot_date values straddling the cutoff.
  // snapshot_date is a pg DATE — we pass YYYY-MM-DD strings.
  function ymd(daysAgo: number): string {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  }

  it("deletes rows older than 365 days and leaves fresher rows alone", async () => {
    await cleanup();
    await seedBaseline();
    // 3 rows: 400d ago (PRUNE), 366d ago (PRUNE — just past floor),
    // 364d ago (KEEP — just inside floor), today (KEEP).
    // 366d-ago row tests the boundary: floor is 365d ago at 00:00 UTC, so
    // 366d-ago < floor is true. 364d-ago row is newer than floor, so kept.
    await db.insert(dashboardMetricSnapshots).values([
      { workspaceId: ws, snapshotDate: ymd(400), velocityBlockersCount: 0, onTrackKrsCount: 0, shippedThisWeekCount: 0 },
      { workspaceId: ws, snapshotDate: ymd(366), velocityBlockersCount: 0, onTrackKrsCount: 0, shippedThisWeekCount: 0 },
      { workspaceId: ws, snapshotDate: ymd(364), velocityBlockersCount: 0, onTrackKrsCount: 0, shippedThisWeekCount: 0 },
      { workspaceId: ws, snapshotDate: ymd(0),   velocityBlockersCount: 0, onTrackKrsCount: 0, shippedThisWeekCount: 0 },
    ]).onConflictDoNothing();

    const { deletedCount } = await pruneOldMetricSnapshots();
    expect(deletedCount).toBe(2);

    const remaining = await db
      .select({ d: dashboardMetricSnapshots.snapshotDate })
      .from(dashboardMetricSnapshots)
      .where(eq(dashboardMetricSnapshots.workspaceId, ws));
    const remainingDates = remaining.map((r) => r.d).sort();
    expect(remainingDates).toEqual([ymd(364), ymd(0)].sort());
  });

  it("is a no-op when nothing is past the retention floor", async () => {
    await cleanup();
    await seedBaseline();
    await db.insert(dashboardMetricSnapshots).values([
      { workspaceId: ws, snapshotDate: ymd(10), velocityBlockersCount: 0, onTrackKrsCount: 0, shippedThisWeekCount: 0 },
    ]).onConflictDoNothing();
    const { deletedCount } = await pruneOldMetricSnapshots();
    expect(deletedCount).toBe(0);
  });
});
