/**
 * Pure helpers for the v2 Plans page (B1).
 *
 * Filtering and counts live here so they can be unit-tested without
 * spinning up React or React Query.
 */

import type { Plan, KeyResult, Initiative } from "@/hooks/use-api";
import type { DriftFinding } from "@/hooks/use-drift-radar";
import { tokens } from "@/lib/design-tokens";

export type InsightFilter = "drifting" | "atRisk" | "stale" | "noCheckins" | null;
export type StatusFilter = "all" | "active" | "draft" | "at_risk" | "archived";

export interface PlanFilterContext {
  /** Map of planId → plan-level "is drifting" boolean (any nested initiative has a drift finding). */
  driftingPlanIds: Set<string>;
  /** Map of planId → days since the most recent check-in on any of its KRs. null = never. */
  daysSinceLastCheckinByPlan: Map<string, number | null>;
  /** Map of planId → total check-in count across all of its KRs. */
  checkinCountByPlan: Map<string, number>;
}

/**
 * Days threshold for "stale" - a plan is stale if its newest check-in is
 * older than this. Stale also implies the plan has at least one check-in
 * (zero-check-in case is its own filter).
 */
export const STALE_DAYS_THRESHOLD = 14;

/**
 * Derive the set of plan IDs that contain at least one drift finding.
 *
 * Two anchoring strategies (C9, codex):
 *   - Composite findings: initiativeId is set → project up via the supplied
 *     initiativeId→planId resolver.
 *   - customer_signal findings: initiativeId is null; the finding is anchored
 *     to a KR instead. Task 11 attached keyResult.planId to the API response,
 *     so we use that path directly.
 *
 * Resolved/accepted findings are excluded in both branches.
 */
export function computeDriftingPlanIds(
  findings: DriftFinding[],
  initiativeIdToPlanId: Map<string, string>,
): Set<string> {
  const result = new Set<string>();
  for (const f of findings) {
    if (f.status === "resolved" || f.status === "accepted") continue;
    // CS findings (C9): KR-anchored - the attached keyResult carries the planId.
    if (!f.initiativeId) {
      if (f.keyResult?.planId) result.add(f.keyResult.planId);
      continue;
    }
    const planId = initiativeIdToPlanId.get(f.initiativeId);
    if (planId) result.add(planId);
  }
  return result;
}


/**
 * Apply a single insight filter to the list of plans.
 */
export function applyInsightFilter(
  plans: Plan[],
  filter: InsightFilter,
  ctx: PlanFilterContext,
): Plan[] {
  if (!filter) return plans;
  switch (filter) {
    case "drifting":
      return plans.filter((p) => ctx.driftingPlanIds.has(p.id));
    case "atRisk":
      return plans.filter((p) => p.status === "at_risk" || p.status === "behind");
    case "stale": {
      return plans.filter((p) => {
        const days = ctx.daysSinceLastCheckinByPlan.get(p.id);
        return days !== null && days !== undefined && days >= STALE_DAYS_THRESHOLD;
      });
    }
    case "noCheckins":
      return plans.filter((p) => (ctx.checkinCountByPlan.get(p.id) ?? 0) === 0);
    default:
      return plans;
  }
}

/**
 * Apply the status chip filter. "All" passes through.
 */
export function applyStatusFilter(plans: Plan[], status: StatusFilter): Plan[] {
  if (status === "all") return plans;
  return plans.filter((p) => p.status === status);
}

/** Apply the search box (matches against plan name, case-insensitive). */
export function applySearchFilter(plans: Plan[], query: string): Plan[] {
  const q = query.trim().toLowerCase();
  if (!q) return plans;
  return plans.filter((p) => p.name.toLowerCase().includes(q));
}

export interface StatusCounts {
  all: number;
  active: number;
  draft: number;
  at_risk: number;
  archived: number;
}

/**
 * Counts per status bucket. Anything not in the chip set still contributes
 * to `all`. We bucket "behind" with "at_risk" since the chip row has no
 * "Behind" pill - both render as the amber "At risk" chip.
 */
export function computeStatusCounts(plans: Plan[]): StatusCounts {
  const counts: StatusCounts = { all: 0, active: 0, draft: 0, at_risk: 0, archived: 0 };
  for (const p of plans) {
    counts.all += 1;
    if (p.status === "active" || p.status === "on_track") counts.active += 1;
    else if (p.status === "draft") counts.draft += 1;
    else if (p.status === "at_risk" || p.status === "behind") counts.at_risk += 1;
    else if (p.status === "archived") counts.archived += 1;
  }
  return counts;
}

/**
 * Workspace-level totals shown in the page header subtitle.
 */
export interface PlanWithObjectives extends Plan {
  objectives?: { keyResults?: KeyResult[] }[];
}

export function computeHeaderTotals(args: {
  plans: PlanWithObjectives[];
  initiatives: Initiative[];
}): { plans: number; krs: number; initiatives: number } {
  let krs = 0;
  for (const p of args.plans) {
    for (const o of p.objectives ?? []) {
      krs += (o.keyResults ?? []).length;
    }
  }
  return { plans: args.plans.length, krs, initiatives: args.initiatives.length };
}

/**
 * Map status enum → tone for the Pill primitive.
 */
export type PillTone = "violet" | "red" | "amber" | "green" | "neutral";
export function statusToTone(status: string): PillTone {
  switch (status) {
    case "active":
    case "on_track":
      return "green";
    case "at_risk":
      return "amber";
    case "behind":
      return "red";
    case "completed":
      return "violet";
    case "draft":
      return "neutral";
    case "archived":
      return "neutral";
    default:
      return "neutral";
  }
}

/** Human label for status enum (used in pills + sub-row). */
export function statusToLabel(status: string): string {
  switch (status) {
    case "active":
      return "Active";
    case "on_track":
      return "On track";
    case "at_risk":
      return "At risk";
    case "behind":
      return "Behind";
    case "completed":
      return "Completed";
    case "draft":
      return "Draft";
    case "archived":
      return "Archived";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1);
  }
}

/** Color used for the small left-icon tile (deterministic from plan id). */
export function colorForPlan(plan: Plan, fallback = tokens.accent.violet): string {
  const palette = [
    tokens.accent.violet,
    tokens.status.error,
    tokens.status.warning,
    tokens.status.success,
    tokens.fg.muted,
  ];
  // Simple hash so the same plan keeps the same color across renders.
  let h = 0;
  for (let i = 0; i < plan.id.length; i++) h = (h * 31 + plan.id.charCodeAt(i)) >>> 0;
  return palette[h % palette.length] ?? fallback;
}

/** Format a date range like "Apr - Jun 2026" / "Apr 2026 - Jan 2027". */
export function formatPlanDateRange(start: string, end: string): string {
  const startDate = new Date(start);
  const endDate = new Date(end);
  const startMonth = startDate.toLocaleString("default", { month: "short" });
  const endMonth = endDate.toLocaleString("default", { month: "short" });
  const startYear = startDate.getFullYear();
  const endYear = endDate.getFullYear();
  if (startYear === endYear) return `${startMonth} - ${endMonth} ${startYear}`;
  return `${startMonth} ${startYear} - ${endMonth} ${endYear}`;
}
