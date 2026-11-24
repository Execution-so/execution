/**
 * Pure helpers for the Initiatives v2 page (B3).
 *
 * Kept isolated from React + UI so they're easy to unit test:
 *   - computeStatusCounts: 5 status buckets (Active, Planned, Blocked,
 *     Drifting, Completed). "Drifting" is cross-cutting - an Active initiative
 *     can also be Drifting.
 *   - isActiveDrift: which DriftFinding statuses count toward "Drifting"
 *     (resolved/accepted are excluded - those are deliberate user actions).
 *
 * Status mapping (CLAUDE.md initiative status table):
 *   not_started → Planned
 *   in_progress → Active
 *   blocked     → Blocked
 *   completed   → Completed
 *   cancelled   → not surfaced in summary cards
 */

import type { DriftFinding, DriftFindingStatus } from "@/hooks/use-drift-radar";
import { toDateOnly } from "@/lib/date-only";

/** Statuses that mean the finding is currently "active" against the initiative. */
const ACTIVE_DRIFT_STATUSES: ReadonlySet<DriftFindingStatus> = new Set<DriftFindingStatus>([
  "new",
  "acknowledged",
  "snoozed",
]);

export function isActiveDriftFinding(f: { status: DriftFindingStatus }): boolean {
  return ACTIVE_DRIFT_STATUSES.has(f.status);
}

/**
 * Why each drifting initiative reads "Drifting": the claim of its active
 * finding, by initiative id. The drift list sends one finding per initiative.
 */
export function driftByInitiative(findings: ReadonlyArray<DriftFinding>): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of findings) {
    if (f.initiativeId && isActiveDriftFinding(f) && !out.has(f.initiativeId)) out.set(f.initiativeId, f.claim);
  }
  return out;
}

export type InitiativeLite = { id: string; status: string; endDate?: string | null };

export type StatusCounts = {
  active: number;
  planned: number;
  blocked: number;
  drifting: number;
  completed: number;
  overdue: number;
  total: number;
};

/** Statuses that are never "overdue" no matter how far past their end date. */
const NOT_OVERDUE_STATUSES = new Set(["completed", "cancelled"]);

/**
 * Mirrors the server definition in `server/lib/dashboard/overdue-initiatives.ts`:
 * endDate strictly before today, status not completed/cancelled. `today` is
 * the caller's local calendar day (see `date-only.ts`) rather than the
 * server's UTC day - the two can disagree for an hour or two around
 * midnight UTC, which is an acceptable client/server skew for a quick filter.
 */
export function isOverdueInitiative(
  i: { status: string; endDate?: string | null },
  today: string,
): boolean {
  return !!i.endDate && i.endDate < today && !NOT_OVERDUE_STATUSES.has(i.status);
}

/**
 * Build the 5-card summary counts. "Drifting" is a join of `initiatives`
 * with active drift findings - an Active initiative with an open finding
 * counts as both Active AND Drifting. Total is just the count of
 * non-cancelled initiatives in the supplied list.
 */
export function computeStatusCounts(
  initiatives: ReadonlyArray<InitiativeLite>,
  driftFindings: ReadonlyArray<DriftFinding> = [],
  now: Date = new Date(),
): StatusCounts {
  const driftingIds = new Set<string>();
  for (const f of driftFindings) {
    if (!f.initiativeId) continue;
    if (!isActiveDriftFinding(f)) continue;
    driftingIds.add(f.initiativeId);
  }

  const today = toDateOnly(now);
  let active = 0;
  let planned = 0;
  let blocked = 0;
  let completed = 0;
  let drifting = 0;
  let overdue = 0;
  let total = 0;
  for (const i of initiatives) {
    if (i.status === "cancelled") continue;
    total += 1;
    switch (i.status) {
      case "in_progress":
        active += 1;
        break;
      case "not_started":
        planned += 1;
        break;
      case "blocked":
        blocked += 1;
        break;
      case "completed":
        completed += 1;
        break;
    }
    if (driftingIds.has(i.id)) drifting += 1;
    if (isOverdueInitiative(i, today)) overdue += 1;
  }
  return { active, planned, blocked, drifting, completed, overdue, total };
}

export type Filter = "All" | "Active" | "Planned" | "Blocked" | "Completed" | "Overdue";

const FILTER_VALUES: ReadonlyArray<Filter> = [
  "All",
  "Active",
  "Planned",
  "Blocked",
  "Completed",
  "Overdue",
];

const FILTER_TO_STATUS: Record<Exclude<Filter, "All" | "Overdue">, string> = {
  Active: "in_progress",
  Planned: "not_started",
  Blocked: "blocked",
  Completed: "completed",
};

/**
 * Apply the pill-row filter + free-text search to a list of initiatives.
 * Search matches on title (case-insensitive). Status filter excludes
 * everything not matching the chosen bucket. "All" returns everything.
 * "Overdue" uses `isOverdueInitiative` against `now` (defaults to real time).
 *
 * Pure function - exposed for unit testing without React.
 */
export function filterInitiatives<
  T extends { title: string; status: string; endDate?: string | null },
>(initiatives: ReadonlyArray<T>, filter: Filter, search: string, now: Date = new Date()): T[] {
  const q = search.trim().toLowerCase();
  const today = toDateOnly(now);
  return initiatives.filter((i) => {
    if (q && !i.title.toLowerCase().includes(q)) return false;
    if (filter === "All") return true;
    if (filter === "Overdue") return isOverdueInitiative(i, today);
    return i.status === FILTER_TO_STATUS[filter];
  });
}

/**
 * Parse a `?filter=` URL param into a Filter, case-insensitively. Missing or
 * unrecognized values fall back to "All" so a stale/bad link never breaks
 * the page.
 */
export function parseFilterParam(raw: string | null | undefined): Filter {
  if (!raw) return "All";
  const match = FILTER_VALUES.find((f) => f.toLowerCase() === raw.toLowerCase());
  return match ?? "All";
}
