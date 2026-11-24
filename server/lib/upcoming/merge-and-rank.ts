export type UpcomingItemType = "milestone" | "check-in" | "review";

export interface UpcomingItemRow {
  id: string;
  title: string;
  type: UpcomingItemType;
  dueAt: Date;
  teamLabel: string | null;
  href: string;
}

const CAP = 6;
const QUOTAS: Record<UpcomingItemType, number> = {
  milestone: 3,
  "check-in": 2,
  review: 1,
};

/**
 * Merge three pre-sorted (dueAt ASC) source lists into a single capped list
 * with balanced source quotas. Same-day ties resolve milestone → check-in
 * → review via stable sort insertion order.
 *
 * Pure function — no DB calls. Exported for unit testing.
 */
export function mergeAndRank(
  milestones: UpcomingItemRow[],
  checkins:   UpcomingItemRow[],
  reviews:    UpcomingItemRow[],
): UpcomingItemRow[] {
  const sources: Record<UpcomingItemType, UpcomingItemRow[]> = {
    milestone: [...milestones].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()),
    "check-in": [...checkins].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()),
    review:     [...reviews].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()),
  };

  // Step 1: take up to quota from each source.
  const reserved: UpcomingItemRow[] = [];
  const remaining: UpcomingItemRow[] = [];
  for (const type of ["milestone", "check-in", "review"] as const) {
    const list = sources[type];
    const q = QUOTAS[type];
    reserved.push(...list.slice(0, q));
    remaining.push(...list.slice(q));
  }

  // Step 2: fill slack from the remaining pool, soonest first.
  const slack = CAP - reserved.length;
  const fillers = slack > 0
    ? remaining.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()).slice(0, slack)
    : [];

  // Step 3: concat then final stable sort by dueAt. Same-day ties keep the
  // source order (milestone → check-in → review → fillers) from step 1
  // because Array.prototype.sort is stable in V8 since Node 12.
  return [...reserved, ...fillers].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}
