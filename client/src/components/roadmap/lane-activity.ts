import type { Initiative, RoadmapSwimLane } from "@/hooks/use-api";

/**
 * Pure helpers for the v2 Roadmap "auto-collapse inactive lanes" UX (B2 §4).
 *
 * A swim lane is considered inactive when none of its initiatives have been
 * touched in the last 30 days. We measure activity from the `updatedAt`
 * timestamps already attached to every Initiative - a check-in, status
 * change, or any field edit bumps the row, so this is a reasonable proxy
 * without a backend extension. Lanes with zero initiatives are also inactive
 * (empty lanes get folded by default so the user sees only what's moving).
 */

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/** Returns the most recent `updatedAt` across the lane's initiatives, or null. */
export function laneLastActivity(lane: RoadmapSwimLane, now: Date = new Date()): Date | null {
  let latest: Date | null = null;
  for (const init of lane.initiatives) {
    // Prefer updatedAt; if it's missing OR an invalid timestamp (empty
    // string), fall through to createdAt.
    const stamp = parseStamp(init.updatedAt) ?? parseStamp(init.createdAt);
    if (stamp === null) continue;
    // Future dates are treated as "now" - defensive against clock skew.
    const clamped = stamp > now ? now : stamp;
    if (latest === null || clamped > latest) latest = clamped;
  }
  return latest;
}

function parseStamp(input: string | null | undefined): Date | null {
  if (!input) return null;
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** True when the lane has had no initiative activity in `windowMs` (default 30d). */
export function isLaneInactive(
  lane: RoadmapSwimLane,
  now: Date = new Date(),
  windowMs: number = THIRTY_DAYS_MS,
): boolean {
  const latest = laneLastActivity(lane, now);
  if (latest === null) return true;
  return now.getTime() - latest.getTime() > windowMs;
}

/** Splits lanes into active (recent activity) and inactive groups. Order preserved within each group. */
export function partitionLanesByActivity(
  lanes: ReadonlyArray<RoadmapSwimLane>,
  now: Date = new Date(),
): { active: RoadmapSwimLane[]; inactive: RoadmapSwimLane[] } {
  const active: RoadmapSwimLane[] = [];
  const inactive: RoadmapSwimLane[] = [];
  for (const lane of lanes) {
    if (isLaneInactive(lane, now)) inactive.push(lane);
    else active.push(lane);
  }
  return { active, inactive };
}

/** Helper exported for tests; returns the timestamp used for an initiative's "last touched" signal. */
export function initiativeTouchedAt(init: Initiative): string | null {
  return (init.updatedAt && init.updatedAt.length > 0
    ? init.updatedAt
    : init.createdAt) || null;
}
