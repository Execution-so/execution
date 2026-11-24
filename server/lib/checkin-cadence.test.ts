import { describe, it, expect } from "vitest";
import {
  isCheckinStale,
  shouldSendReminderOnCadence,
  getCadencePeriodStart,
  isDueForCadencePeriod,
} from "./checkin-cadence";

const NOW = new Date("2026-06-19T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe("isCheckinStale", () => {
  it("weekly: stale after 7 days", () => {
    expect(isCheckinStale(daysAgo(6), "weekly", NOW)).toBe(false);
    expect(isCheckinStale(daysAgo(8), "weekly", NOW)).toBe(true);
  });
  it("biweekly: a 10-day-old check-in is NOT stale (was nagged weekly before)", () => {
    expect(isCheckinStale(daysAgo(10), "biweekly", NOW)).toBe(false);
    expect(isCheckinStale(daysAgo(15), "biweekly", NOW)).toBe(true);
  });
  it("monthly: stale after 30 days", () => {
    expect(isCheckinStale(daysAgo(20), "monthly", NOW)).toBe(false);
    expect(isCheckinStale(daysAgo(31), "monthly", NOW)).toBe(true);
  });
  it("null cadence falls back to weekly (7d); no check-in is always stale", () => {
    expect(isCheckinStale(daysAgo(8), null, NOW)).toBe(true);
    expect(isCheckinStale(null, "monthly", NOW)).toBe(true);
  });
  it("a workspace cadence outside the three reads as weekly (the column is still varchar)", () => {
    expect(isCheckinStale(daysAgo(6), "daily", NOW)).toBe(false);
    expect(isCheckinStale(daysAgo(8), "daily", NOW)).toBe(true);
  });
});

describe("shouldSendReminderOnCadence (UTC)", () => {
  const TZ = "UTC";
  it("weekly always fires", () => {
    expect(shouldSendReminderOnCadence("weekly", new Date("2026-06-01T09:00:00Z"), TZ)).toBe(true);
    expect(shouldSendReminderOnCadence(null, new Date("2026-06-08T09:00:00Z"), TZ)).toBe(true);
  });
  it("monthly fires only in the first 7 days of the month (the first matching weekday)", () => {
    expect(shouldSendReminderOnCadence("monthly", new Date("2026-06-03T09:00:00Z"), TZ)).toBe(true);
    expect(shouldSendReminderOnCadence("monthly", new Date("2026-06-10T09:00:00Z"), TZ)).toBe(false);
  });
  it("biweekly fires on alternating weeks (deterministic parity)", () => {
    const a = shouldSendReminderOnCadence("biweekly", new Date("2026-06-01T09:00:00Z"), TZ);
    const b = shouldSendReminderOnCadence("biweekly", new Date("2026-06-08T09:00:00Z"), TZ);
    expect(a).not.toBe(b); // adjacent weeks differ
  });
  it("monthly uses the workspace timezone for day-of-month (tz changes the answer)", () => {
    const instant = new Date("2026-07-01T02:00:00Z"); // UTC: July 1 (day 1) | LA (UTC-7): June 30 (day 30)
    expect(shouldSendReminderOnCadence("monthly", instant, "UTC")).toBe(true); // first week in UTC
    expect(shouldSendReminderOnCadence("monthly", instant, "America/Los_Angeles")).toBe(false); // still June 30 local
  });
});

describe("getCadencePeriodStart (UTC)", () => {
  const TZ = "UTC";
  it("monthly: start of the tz-local calendar month", () => {
    const start = getCadencePeriodStart("monthly", new Date("2026-06-15T09:00:00Z"), TZ);
    expect(start.toISOString()).toBe("2026-06-01T00:00:00.000Z");
  });
  it("weekly: a 7-day period", () => {
    const a = getCadencePeriodStart("weekly", new Date("2026-06-01T09:00:00Z"), TZ);
    const b = getCadencePeriodStart("weekly", new Date("2026-06-03T23:00:00Z"), TZ); // same week
    const c = getCadencePeriodStart("weekly", new Date("2026-06-04T09:00:00Z"), TZ); // next week
    expect(a.toISOString()).toBe("2026-05-28T00:00:00.000Z");
    expect(a.getTime()).toBe(b.getTime());
    expect(c.getTime()).toBeGreaterThan(a.getTime());
  });
  it("biweekly: period boundary lines up with shouldSendReminderOnCadence's eligible/off week split", () => {
    const eligible = new Date("2026-06-08T09:00:00Z"); // eligible (even) week
    const off = new Date("2026-06-15T09:00:00Z"); // off (odd) week, same 14-day period
    expect(shouldSendReminderOnCadence("biweekly", eligible, TZ)).toBe(true);
    expect(shouldSendReminderOnCadence("biweekly", off, TZ)).toBe(false);
    expect(getCadencePeriodStart("biweekly", eligible, TZ).getTime()).toBe(
      getCadencePeriodStart("biweekly", off, TZ).getTime(),
    );
  });
});

describe("isDueForCadencePeriod (missed-window catch-up, UTC)", () => {
  const TZ = "UTC";

  it("monthly: catches up when the once-a-month window was missed and nothing was sent yet", () => {
    // June 8 2026 is the SECOND matching Monday (day 8, past the day<=7
    // window) - the normal window already passed, but there is no watermark.
    const now = new Date("2026-06-08T09:00:00Z");
    expect(isDueForCadencePeriod("monthly", now, TZ, null)).toBe(true);
  });

  it("monthly: does not fire again once a watermark exists for this period", () => {
    const now = new Date("2026-06-08T09:00:00Z");
    const lastSent = new Date("2026-06-08T09:00:05Z"); // sent moments earlier this period
    expect(isDueForCadencePeriod("monthly", now, TZ, lastSent)).toBe(false);
  });

  it("monthly: fires again once the next period starts", () => {
    // July 10 (day 10, past the normal window) with a watermark from June
    // (a prior period) - not the normal in-window path, purely catch-up.
    const now = new Date("2026-07-10T09:00:00Z");
    const lastSent = new Date("2026-06-08T09:00:05Z");
    expect(isDueForCadencePeriod("monthly", now, TZ, lastSent)).toBe(true);
  });

  it("weekly: unchanged, always due in the normal case regardless of watermark", () => {
    const now = new Date("2026-06-01T09:00:00Z");
    expect(isDueForCadencePeriod("weekly", now, TZ, null)).toBe(true);
    expect(isDueForCadencePeriod("weekly", now, TZ, new Date("2026-05-25T09:00:00Z"))).toBe(true);
  });
});
