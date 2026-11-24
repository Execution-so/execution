/**
 * Pure helpers for the GET /momentum/since-last-visit endpoint.
 *
 * Per plan E10:
 *   - `since` query param is parsed and clamped to a 30-day window so a user
 *     returning after 6 months doesn't trigger a full-table scan.
 *   - `aggregateEvents` collapses a list of strategy_events rows into a
 *     count map keyed by eventType. Single SQL roundtrip + in-memory
 *     aggregate keeps the route handler tiny.
 *
 * The route layer is responsible for the actual DB query (which uses the
 * composite index added in this PR) and for the workspace-membership check.
 */

export const SINCE_MAX_DAYS = 30;

export type ParseSinceResult =
  | { ok: true; since: Date }
  | { ok: false; error: string };

export function parseSinceParam(raw: unknown): ParseSinceResult {
  if (typeof raw !== "string" || raw.length === 0) {
    return { ok: false, error: "since query param is required (ISO 8601)" };
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return { ok: false, error: "since is not a valid ISO 8601 date" };
  }
  return { ok: true, since: d };
}

export function clampSince(since: Date, now: Date): { clamped: boolean; since: Date } {
  const capMs = now.getTime() - SINCE_MAX_DAYS * 24 * 60 * 60 * 1000;
  if (since.getTime() < capMs) {
    return { clamped: true, since: new Date(capMs) };
  }
  return { clamped: false, since };
}

export function aggregateEvents<T extends { eventType: string }>(
  events: T[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) {
    const t = event.eventType;
    if (!t || typeof t !== "string") continue;
    counts[t] = (counts[t] ?? 0) + 1;
  }
  return counts;
}
