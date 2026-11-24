/**
 * Per-workspace dashboard metric computation + snapshot writer + storage helpers.
 *
 * Source of truth for the 4 metrics in `dashboard_metric_snapshots`.
 *
 * Compute helpers push aggregation to SQL (count/avg) rather than pulling rows
 * into JS, so this scales linearly with workspace count, not finding count.
 *
 * Spec: docs/superpowers/specs/2026-05-13-dashboard-timeseries-design.md
 */

import { and, asc, count, eq, gte, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  auditLogs,
  dashboardMetricSnapshots,
  driftFindings,
  initiatives,
  keyResults,
  objectives,
  plans,
  type DashboardMetricSnapshot,
} from "../../../shared/schema";
import { getAllActiveWorkspaces } from "../../storage";

const RESOLVED_DRIFT_STATUSES = ["resolved", "snoozed"] as const;

/**
 * Average driftScore across open COMPOSITE findings — single SQL aggregate,
 * returns null when there are no open composite findings (distinct from "0 drift").
 *
 * C8 (codex): customer_signal findings carry driftScore with different semantics
 * (churn-risk %, ticket-surge intensity, etc.) and must NOT be averaged into the
 * composite health metric. Filter to signalType="composite" only.
 */
export async function computeDriftScoreAvg(workspaceId: string): Promise<number | null> {
  const [row] = await db
    .select({
      avg: sql<number | null>`ROUND(AVG(${driftFindings.driftScore}))::int`,
      count: count(),
    })
    .from(driftFindings)
    .where(
      and(
        eq(driftFindings.workspaceId, workspaceId),
        eq(driftFindings.signalType, "composite"),
        notInArray(driftFindings.status, [...RESOLVED_DRIFT_STATUSES])
      )
    );
  if (!row || row.count === 0) return null;
  return row.avg;
}

/**
 * Count of initiatives blocking velocity. Drizzle predicates (no raw SQL):
 *   status='blocked' OR (endDate < today AND status NOT IN completed/cancelled)
 *
 * Schema note: initiatives.endDate is NOT NULL (no need for isNotNull guard).
 * Uses endDate as the "overdue" criterion, matching overdue-initiatives.ts —
 * the existing dashboard signal for plan-vs-reality.
 */
export async function computeVelocityBlockersCount(workspaceId: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const [row] = await db
    .select({ count: count() })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        or(
          eq(initiatives.status, "blocked"),
          and(
            lt(initiatives.endDate, today),
            notInArray(initiatives.status, ["completed", "cancelled"])
          )
        )
      )
    );
  return row?.count ?? 0;
}

/**
 * Count of KRs with status IN (on_track, achieved) joined through
 * objectives→plans for workspace scope.
 */
export async function computeOnTrackKrsCount(workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(keyResults)
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        inArray(keyResults.status, ["on_track", "achieved"])
      )
    );
  return row?.count ?? 0;
}

/**
 * Count of initiatives whose audit_log records a status->completed change in
 * the trailing 7 days. Source: audit_logs (more accurate than initiatives.updatedAt
 * which advances on any field edit). DISTINCT entity_id because an initiative
 * may have multiple status edits within the window.
 *
 * NOTE: this diverges from the existing /dashboard/shipped-this-week endpoint
 * which uses updatedAt. Backlog item logged to align them.
 */
export async function computeShippedThisWeekCount(workspaceId: string): Promise<number> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000);
  const [row] = await db
    .select({ count: sql<number>`COUNT(DISTINCT ${auditLogs.entityId})::int` })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.workspaceId, workspaceId),
        eq(auditLogs.entityType, "initiative"),
        eq(auditLogs.action, "initiative_updated"),
        sql`${auditLogs.metadata} ->> 'status' = 'completed'`,
        gte(auditLogs.createdAt, sevenDaysAgo)
      )
    );
  return row?.count ?? 0;
}

/**
 * Trailing-N-day read helper. Returns rows ASC by snapshot_date. Used by
 * `/dashboard/drift-trend` (90d max) and `/dashboard/metric-sparkline` (30d max).
 */
export async function getDashboardMetricSeries(
  workspaceId: string,
  days: number
): Promise<DashboardMetricSnapshot[]> {
  const cutoff = new Date();
  cutoff.setUTCHours(0, 0, 0, 0);
  cutoff.setUTCDate(cutoff.getUTCDate() - (days - 1));
  return db
    .select()
    .from(dashboardMetricSnapshots)
    .where(
      and(
        eq(dashboardMetricSnapshots.workspaceId, workspaceId),
        gte(dashboardMetricSnapshots.snapshotDate, cutoff.toISOString().slice(0, 10))
      )
    )
    .orderBy(asc(dashboardMetricSnapshots.snapshotDate));
}

export async function upsertDashboardMetricSnapshot(
  workspaceId: string,
  snapshotDate: Date,
  metrics: {
    driftScoreAvg: number | null;
    velocityBlockersCount: number;
    onTrackKrsCount: number;
    shippedThisWeekCount: number;
  }
): Promise<DashboardMetricSnapshot> {
  const [row] = await db
    .insert(dashboardMetricSnapshots)
    .values({
      workspaceId,
      snapshotDate: snapshotDate.toISOString().slice(0, 10),
      ...metrics,
      computedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [dashboardMetricSnapshots.workspaceId, dashboardMetricSnapshots.snapshotDate],
      set: { ...metrics, computedAt: new Date() },
    })
    .returning();
  return row;
}

/**
 * Run a compute helper with logging + a safe fallback if it throws.
 * Spec §11 / eng review D2: one metric failing must NOT skip the entire
 * snapshot for the day — we lose a metric for one day, not all metrics.
 */
async function safeCompute<T>(
  label: string,
  workspaceId: string,
  fn: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[metric-snapshot] ${label} failed for workspace ${workspaceId}:`, err);
    return fallback;
  }
}

export async function computeAndUpsertSnapshot(
  workspaceId: string
): Promise<DashboardMetricSnapshot> {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  // Run all 4 in parallel; isolate failures per metric.
  // We import via the module object (`module.exports`-style) so test spies can
  // intercept individual computes — direct named imports don't expose a spy point.
  const self = await import("./metric-snapshot");
  const [
    driftScoreAvg,
    velocityBlockersCount,
    onTrackKrsCount,
    shippedThisWeekCount,
  ] = await Promise.all([
    safeCompute("driftScoreAvg", workspaceId, () => self.computeDriftScoreAvg(workspaceId), null),
    safeCompute("velocityBlockersCount", workspaceId, () => self.computeVelocityBlockersCount(workspaceId), 0),
    safeCompute("onTrackKrsCount", workspaceId, () => self.computeOnTrackKrsCount(workspaceId), 0),
    safeCompute("shippedThisWeekCount", workspaceId, () => self.computeShippedThisWeekCount(workspaceId), 0),
  ]);

  return upsertDashboardMetricSnapshot(workspaceId, today, {
    driftScoreAvg,
    velocityBlockersCount,
    onTrackKrsCount,
    shippedThisWeekCount,
  });
}

let snapshotJobRunning = false;

export async function runMetricSnapshotJob(): Promise<void> {
  if (snapshotJobRunning) return;
  snapshotJobRunning = true;
  const start = Date.now();
  try {
    const workspaces = await getAllActiveWorkspaces();
    for (const ws of workspaces) {
      const wsStart = Date.now();
      try {
        const row = await computeAndUpsertSnapshot(ws.id);
        console.log(
          `[metric-snapshot] workspace="${ws.name}" computed in ${Date.now() - wsStart}ms ` +
            `drift=${row.driftScoreAvg} blockers=${row.velocityBlockersCount} ` +
            `on_track=${row.onTrackKrsCount} shipped=${row.shippedThisWeekCount}`
        );
      } catch (err) {
        console.error(`[metric-snapshot] failed for workspace ${ws.id}:`, err);
      }
    }
    console.log(`[metric-snapshot] pass complete in ${Date.now() - start}ms`);
  } catch (err) {
    console.error("[metric-snapshot] job failed:", err);
  } finally {
    snapshotJobRunning = false;
  }
}

// Retention floor for dashboard_metric_snapshots. One row per workspace per
// day; at ~100 workspaces this is ~36k rows/year (~1.8 MB) so the ceiling is
// generous. The DriftTrendCard supports 7d/30d/90d windows; 365 leaves
// plenty of headroom if we ever widen to a 1y view.
const METRIC_SNAPSHOT_RETENTION_DAYS = 365;

/**
 * Deletes `dashboard_metric_snapshots` rows older than the retention floor.
 * Idempotent: a no-op while the table is younger than the floor. Run daily
 * (cheap on small data) rather than monthly so we don't need a separate
 * monthly scheduler. Caller catches errors — this should never block the
 * snapshot job itself.
 */
export async function pruneOldMetricSnapshots(): Promise<{ deletedCount: number }> {
  const floor = new Date();
  floor.setUTCDate(floor.getUTCDate() - METRIC_SNAPSHOT_RETENTION_DAYS);
  floor.setUTCHours(0, 0, 0, 0);
  // `snapshot_date` is a pg DATE; toISOString().slice(0,10) → "YYYY-MM-DD".
  const floorDateStr = floor.toISOString().slice(0, 10);
  const start = Date.now();
  const result = await db
    .delete(dashboardMetricSnapshots)
    .where(lt(dashboardMetricSnapshots.snapshotDate, floorDateStr))
    .returning({ id: dashboardMetricSnapshots.id });
  const deletedCount = result.length;
  console.log(
    `[metric-snapshot] pruned ${deletedCount} row(s) older than ${floorDateStr} in ${Date.now() - start}ms`,
  );
  return { deletedCount };
}
