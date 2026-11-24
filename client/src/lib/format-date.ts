import { formatInTimeZone } from "date-fns-tz";

/**
 * Format a date in the user's preferred timezone. Falls back to UTC if `tz`
 * is null or invalid. Accepts ISO strings or Date objects.
 */
export function formatInUserTz(
  date: Date | string,
  fmt: string,
  tz: string | null | undefined,
): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (!tz) return formatInTimeZone(d, "UTC", fmt);
  try {
    return formatInTimeZone(d, tz, fmt);
  } catch {
    return formatInTimeZone(d, "UTC", fmt);
  }
}
