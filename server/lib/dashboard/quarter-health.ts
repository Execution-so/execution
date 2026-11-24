import { db } from "../../db";
import { plans, objectives, keyResults, krPredictions } from "@shared/schema";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

export type QuarterHealthBand = "green" | "amber" | "red";

export interface QuarterHealthRow {
  planId: string;
  planName: string;
  daysRemaining: number;
  currentProgressPct: number;
  forecastGainPct: number;
  forecastFinalPct: number;
  band: QuarterHealthBand;
}

/**
 * Computes KR progress percentage from raw values.
 * Returns a value clamped to [0, 100].
 */
export function computeKrProgress(baseline: number, current: number, target: number): number {
  if (target === baseline) return 0;
  const pct = ((current - baseline) / (target - baseline)) * 100;
  return Math.max(0, Math.min(100, pct));
}

/**
 * Maps a forecast final percentage to a health band.
 * ≥70 → green, 40–69 → amber, <40 → red.
 */
export function computeBand(forecastFinalPct: number): QuarterHealthBand {
  if (forecastFinalPct >= 70) return "green";
  if (forecastFinalPct >= 40) return "amber";
  return "red";
}

/**
 * Returns the number of whole days until the given date (0 if in the past).
 */
export function daysUntil(date: Date | string | null): number {
  if (!date) return 0;
  const end = typeof date === "string" ? new Date(date) : date;
  const ms = end.getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}

/**
 * Collects every plan ID in the subtree rooted at rootPlanId (BFS, includes root).
 * Uses a visited set to guard against cycles in the plan hierarchy.
 */
export async function collectPlanTreeIds(workspaceId: string, rootPlanId: string): Promise<string[]> {
  const all = await db
    .select({ id: plans.id, parentPlanId: plans.parentPlanId })
    .from(plans)
    .where(eq(plans.workspaceId, workspaceId));

  const byParent = new Map<string | null, string[]>();
  for (const p of all) {
    const key = p.parentPlanId ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(p.id);
  }

  const visited = new Set<string>();
  const result: string[] = [];
  const queue: string[] = [rootPlanId];
  while (queue.length) {
    const next = queue.shift()!;
    if (visited.has(next)) continue;
    visited.add(next);
    result.push(next);
    const children = byParent.get(next) ?? [];
    queue.push(...children);
  }
  return result;
}

/**
 * Aggregates KR progress across a set of plan IDs.
 * Uses equal weighting per KR.
 * For forecast: converts predictedFinalValue (raw) → % using the KR's own baseline/target,
 * then takes the higher of current % and predicted %.
 */
export async function aggregateKrProgress(
  planIds: string[]
): Promise<{ current: number; forecast: number }> {
  if (planIds.length === 0) return { current: 0, forecast: 0 };

  const objs = await db
    .select({ id: objectives.id })
    .from(objectives)
    .where(inArray(objectives.planId, planIds));

  const objIds = objs.map((o: { id: string }) => o.id);
  if (objIds.length === 0) return { current: 0, forecast: 0 };

  const krs = await db
    .select({
      id: keyResults.id,
      baseline: keyResults.baseline,
      currentValue: keyResults.currentValue,
      target: keyResults.target,
    })
    .from(keyResults)
    .where(inArray(keyResults.objectiveId, objIds));

  if (krs.length === 0) return { current: 0, forecast: 0 };

  const krIds = krs.map((k: { id: string; baseline: string | null; currentValue: string | null; target: string | null }) => k.id);

  // Fetch the latest prediction per KR. predictedFinalValue is a raw KR value, not a %.
  const predictions = await db
    .select({
      keyResultId: krPredictions.keyResultId,
      predictedFinalValue: krPredictions.predictedFinalValue,
    })
    .from(krPredictions)
    .where(inArray(krPredictions.keyResultId, krIds));

  // Keep only the most recent prediction per KR (predictedAt DESC — last row wins due to query order)
  const predByKr = new Map<string, number>();
  for (const p of predictions) {
    if (p.predictedFinalValue !== null && p.predictedFinalValue !== undefined) {
      predByKr.set(p.keyResultId, Number(p.predictedFinalValue));
    }
  }

  let currentSum = 0;
  let forecastSum = 0;

  for (const kr of krs) {
    const baseline = Number(kr.baseline ?? 0);
    const current = Number(kr.currentValue ?? 0);
    const target = Number(kr.target ?? 0);

    const currentPct = computeKrProgress(baseline, current, target);
    currentSum += currentPct;

    const rawPredicted = predByKr.get(kr.id);
    const forecastPct =
      typeof rawPredicted === "number"
        ? computeKrProgress(baseline, rawPredicted, target)
        : currentPct;

    // Forecast should never be worse than current (predictions are forward-looking)
    forecastSum += Math.max(currentPct, Math.min(100, forecastPct));
  }

  return {
    current: currentSum / krs.length,
    forecast: forecastSum / krs.length,
  };
}

/**
 * Entry point: computes quarter health for every top-level active plan in a workspace.
 */
export async function computeQuarterHealth(workspaceId: string): Promise<QuarterHealthRow[]> {
  const topLevelActive = await db
    .select()
    .from(plans)
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        isNull(plans.parentPlanId),
        or(
          eq(plans.status, "active"),
          eq(plans.status, "on_track"),
          eq(plans.status, "at_risk")
        )
      )
    );

  const rows: QuarterHealthRow[] = [];

  for (const plan of topLevelActive) {
    const treeIds = await collectPlanTreeIds(workspaceId, plan.id);
    const { current, forecast } = await aggregateKrProgress(treeIds);

    const currentProgressPct = Math.round(current);
    const forecastFinalPct = Math.round(Math.min(100, forecast));
    const forecastGainPct = Math.max(0, forecastFinalPct - currentProgressPct);

    rows.push({
      planId: plan.id,
      planName: plan.name,
      daysRemaining: daysUntil(plan.timePeriodEnd),
      currentProgressPct,
      forecastGainPct,
      forecastFinalPct,
      band: computeBand(forecastFinalPct),
    });
  }

  return rows;
}
