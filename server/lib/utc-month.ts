/**
 * 00:00 UTC on the first of `now`'s UTC month. Usage rows are keyed by this
 * date, so it must not depend on the server's time zone: a local-midnight
 * date serialised with toISOString lands on the previous month east of UTC.
 */
export function startOfUtcMonth(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** The `workspace_ai_usage.month` key, e.g. "2026-10-01". */
export function utcMonthKey(now: Date = new Date()): string {
  return startOfUtcMonth(now).toISOString().slice(0, 10);
}
