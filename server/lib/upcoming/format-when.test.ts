import { describe, it, expect } from "vitest";
import { formatUpcomingWhen } from "./format-when";

describe("formatUpcomingWhen", () => {
  it("returns 'Today' when dueAt is the same UTC date as now", () => {
    const now    = new Date("2026-05-13T08:00:00Z");
    const dueAt  = new Date("2026-05-13T00:00:00Z"); // date column → midnight UTC
    expect(formatUpcomingWhen(dueAt, now)).toBe("Today");
  });

  it("returns 'Tomorrow' for dueAt one UTC day ahead, even when now is past noon", () => {
    // Regression guard for the ms-distance bug: with Math.round on ms-diff,
    // now=15:00 + due=tomorrow-midnight would round to 0 days → "Today".
    const now    = new Date("2026-05-13T15:00:00Z");
    const dueAt  = new Date("2026-05-14T00:00:00Z");
    expect(formatUpcomingWhen(dueAt, now)).toBe("Tomorrow");
  });

  it("returns the weekday name for 2-6 days out", () => {
    const now    = new Date("2026-05-13T00:00:00Z"); // Wednesday
    const dueAt  = new Date("2026-05-17T00:00:00Z"); // Sunday (4 days out)
    expect(formatUpcomingWhen(dueAt, now)).toBe("Sunday");
  });

  it("returns weekday name at the 6-day boundary", () => {
    const now    = new Date("2026-05-13T00:00:00Z"); // Wednesday
    const dueAt  = new Date("2026-05-19T00:00:00Z"); // Tuesday (6 days out)
    expect(formatUpcomingWhen(dueAt, now)).toBe("Tuesday");
  });

  it("returns 'Today' for a dueAt earlier than now (defensive clock-skew)", () => {
    const now    = new Date("2026-05-13T00:00:00Z");
    const dueAt  = new Date("2026-05-12T00:00:00Z"); // yesterday
    expect(formatUpcomingWhen(dueAt, now)).toBe("Today");
  });
});
