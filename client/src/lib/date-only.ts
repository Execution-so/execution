import { format, parseISO } from "date-fns";

/**
 * Helpers for `date` columns ("YYYY-MM-DD", no time, no zone).
 *
 * Native `new Date("2026-07-01")` is UTC midnight, which is the evening of
 * June 30 for anyone west of UTC. `date.toISOString()` converts local midnight
 * to UTC, which is the previous day for anyone east of UTC (Amman). Both
 * directions must stay on the viewer's local calendar.
 */

/** "YYYY-MM-DD" -> local midnight on that calendar day. A full ISO timestamp still parses as-is. */
export function parseDateOnly(value: string): Date {
  return parseISO(value);
}

/** Local calendar date of `d` -> "YYYY-MM-DD". */
export function toDateOnly(d: Date): string {
  return format(d, "yyyy-MM-dd");
}
