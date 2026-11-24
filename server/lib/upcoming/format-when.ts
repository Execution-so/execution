/**
 * Format a date-only `dueAt` (Postgres `date` column, midnight UTC) as a
 * human-readable label relative to `now`. Used by UpcomingCard rows.
 *
 * Compares CALENDAR DATES in UTC, not millisecond distance. The naive form
 * `Math.round((dueAt - now) / 86400_000)` mislabels tomorrow-midnight as
 * "Today" once `now` crosses noon UTC.
 */
export function formatUpcomingWhen(dueAt: Date, now: Date): string {
  const dueDay = Date.UTC(dueAt.getUTCFullYear(), dueAt.getUTCMonth(), dueAt.getUTCDate());
  const nowDay = Date.UTC(now.getUTCFullYear(),  now.getUTCMonth(),  now.getUTCDate());
  const days = Math.round((dueDay - nowDay) / 86400_000);

  if (days <= 0)  return "Today";
  if (days === 1) return "Tomorrow";
  if (days <= 6)  return dueAt.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
