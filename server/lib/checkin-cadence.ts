import { measurementFrequencyEnum, type MeasurementFrequency } from "@shared/schema";
import { freqDays } from "./upcoming/queries";

/**
 * Days in a workspace's check-in cadence. workspaces.default_checkin_cadence is
 * still varchar (only key_results.measurement_frequency is the enum), so it is
 * narrowed here: a value outside the three reads as weekly.
 */
export function cadenceDays(cadence: string | null | undefined): number {
  const known = (measurementFrequencyEnum.enumValues as readonly string[]).includes(cadence ?? "");
  return freqDays(known ? (cadence as MeasurementFrequency) : null);
}

/** True when the last check-in is older than the workspace's cadence window (weekly 7 / biweekly 14 / monthly 30; null→7). */
export function isCheckinStale(
  lastCheckinDate: Date | null | undefined,
  cadence: string | null | undefined,
  now: Date,
): boolean {
  if (!lastCheckinDate) return true;
  const staleDays = cadenceDays(cadence);
  const staleBefore = new Date(now.getTime() - staleDays * 86_400_000);
  return lastCheckinDate < staleBefore;
}

/**
 * Calendar-anchored firing rule layered on top of the existing day+time match:
 *  - weekly   → every matching day
 *  - biweekly → every OTHER matching day (tz-local week-number parity; no anchor row)
 *  - monthly  → the FIRST matching weekday of the month (tz-local day-of-month ≤ 7)
 * Computed in the workspace timezone for consistency with isCheckinTime.
 */
export function shouldSendReminderOnCadence(
  cadence: string | null | undefined,
  now: Date,
  tz: string,
): boolean {
  const c = cadence ?? "weekly";
  if (c === "weekly") return true;

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const y = get("year");
  const mo = get("month");
  const d = get("day");

  if (c === "monthly") return d <= 7;
  if (c === "biweekly") {
    const epochDay = Math.floor(Date.UTC(y, mo - 1, d) / 86_400_000);
    return Math.floor(epochDay / 7) % 2 === 0;
  }
  return true;
}

/**
 * Start of the cadence period containing `now`, in the workspace timezone,
 * as an absolute Date comparable to a last-sent watermark. weekly/biweekly
 * reuse the same tz-local day math and epoch-day/week grouping as
 * shouldSendReminderOnCadence, so a period's boundary lines up with its
 * eligible/off week split; monthly is the tz-local calendar month.
 */
export function getCadencePeriodStart(
  cadence: string | null | undefined,
  now: Date,
  tz: string,
): Date {
  const c = cadence ?? "weekly";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const y = get("year");
  const mo = get("month");
  const d = get("day");

  if (c === "monthly") return new Date(Date.UTC(y, mo - 1, 1));

  const epochDay = Math.floor(Date.UTC(y, mo - 1, d) / 86_400_000);
  const periodDays = c === "biweekly" ? 14 : 7;
  const periodIndex = Math.floor(epochDay / periodDays);
  return new Date(periodIndex * periodDays * 86_400_000);
}

/**
 * Reminder catch-up gate: due on the normal in-window cadence match, OR
 * once the cadence anchor has passed for the current period with nothing
 * sent for that period yet. Without this, a MONTHLY workspace has exactly
 * one 15-minute send window a month; if the cron process was down for it,
 * the old eligibility check alone never fires again until next month. This
 * catches up on the next tick instead, and last_sent_at before the period
 * start is what tells a missed period apart from an already-sent one.
 */
export function isDueForCadencePeriod(
  cadence: string | null | undefined,
  now: Date,
  tz: string,
  lastSentAt: Date | null | undefined,
): boolean {
  if (shouldSendReminderOnCadence(cadence, now, tz)) return true;
  if (!lastSentAt) return true;
  return lastSentAt < getCadencePeriodStart(cadence, now, tz);
}
