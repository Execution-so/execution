import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { computeBarPosition, computeTimelineRange, formatMarkerDate, generateColumns, nudgeBarDates } from "./timeline-math";
import type { RoadmapSwimLane } from "@/hooks/use-api";

describe("computeBarPosition", () => {
  const columns = generateColumns(
    { start: new Date(2026, 0, 1), end: new Date(2026, 11, 31, 23, 59, 59, 999) },
    "month"
  );
  const colW = 150;

  it("returns null when both endpoints are outside the range", () => {
    expect(computeBarPosition("2025-01-01", "2025-02-01", columns, colW)).toBeNull();
  });

  it("clamps to timeline start when start is before range", () => {
    const pos = computeBarPosition("2025-12-01", "2026-02-15", columns, colW);
    expect(pos).not.toBeNull();
    expect(pos!.leftPx).toBe(0);
  });

  it("returns position for a normal mid-range bar", () => {
    const pos = computeBarPosition("2026-03-01", "2026-04-01", columns, colW);
    expect(pos).not.toBeNull();
    expect(pos!.leftPx).toBeGreaterThan(0);
    expect(pos!.widthPx).toBeGreaterThan(40);
  });

  it("enforces minimum 40px width", () => {
    const pos = computeBarPosition("2026-03-01", "2026-03-02", columns, colW);
    expect(pos!.widthPx).toBe(40);
  });

  it("works with single-column timeline", () => {
    const single = generateColumns(
      { start: new Date(2026, 5, 1), end: new Date(2026, 5, 30, 23, 59, 59, 999) },
      "month"
    );
    const pos = computeBarPosition("2026-06-10", "2026-06-20", single, colW);
    expect(pos).not.toBeNull();
  });

  it("returns position when end is past timeline (clamps)", () => {
    const pos = computeBarPosition("2026-11-01", "2027-02-15", columns, colW);
    expect(pos).not.toBeNull();
  });
});

describe("computeTimelineRange", () => {
  it("anchors to current year when no initiatives or plans provided", () => {
    const range = computeTimelineRange([], new Date().getFullYear());
    const currentYear = new Date().getFullYear();
    expect(range.start.getFullYear()).toBe(currentYear);
    expect(range.end.getFullYear()).toBeGreaterThanOrEqual(currentYear);
  });

  it("expands range when an initiative spans multiple years", () => {
    const fakeLane = {
      initiatives: [{ startDate: "2024-06-01", endDate: "2027-03-15" }],
    } as unknown as RoadmapSwimLane;
    const range = computeTimelineRange([fakeLane], 2026);
    expect(range.start.getFullYear()).toBeLessThanOrEqual(2024);
    expect(range.end.getFullYear()).toBeGreaterThanOrEqual(2027);
  });
});

// Date-only strings ("YYYY-MM-DD") are calendar dates. Native `new Date(s)`
// reads them as UTC midnight, which is the previous local day west of UTC.
// Columns are built in local time, so the two must agree.
describe("date-only strings resolve to the local calendar day (America/Los_Angeles)", () => {
  let prevTz: string | undefined;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
  });
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });

  it("control: this process is west of UTC", () => {
    expect(new Date("2026-01-01").getFullYear()).toBe(2025);
  });

  it("computeTimelineRange does not pull in the previous year for a Jan 1 start", () => {
    const lane = {
      initiatives: [{ startDate: "2026-01-01", endDate: "2026-03-01" }],
    } as unknown as RoadmapSwimLane;
    const range = computeTimelineRange([lane], 2026);
    expect(range.start.getFullYear()).toBe(2026);
  });

  it("computeBarPosition starts a Mar 1 bar exactly at the March column", () => {
    const columns = generateColumns(
      { start: new Date(2026, 0, 1), end: new Date(2026, 11, 31, 23, 59, 59, 999) },
      "month",
    );
    const pos = computeBarPosition("2026-03-01", "2026-04-01", columns, 150);
    expect(pos!.leftPx).toBe(300);
  });

  it("formatMarkerDate keeps the calendar day", () => {
    expect(formatMarkerDate("2026-01-01")).toBe("Jan 1");
  });
});

// Keyboard steps parse and serialize date-only strings: west of UTC a native
// parse lands a day early, east of UTC toISOString does. Run both.
describe.each([
  ["America/Los_Angeles", () => new Date("2026-07-01").getDate(), 30],
  ["Asia/Amman", () => new Date(2026, 6, 1).getUTCDate(), 30],
] as const)("nudgeBarDates (%s)", (tz, control, controlDay) => {
  let prevTz: string | undefined;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = tz;
  });
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });

  it("control: native dates shift a day in this zone", () => {
    expect(control()).toBe(controlDay);
  });

  it("moves one column of each view and keeps the length in days", () => {
    const move = (view: "week" | "month" | "quarter" | "year", step: 1 | -1) =>
      nudgeBarDates("2026-07-01", "2026-09-15", view, step, false);
    expect(move("week", 1)).toEqual({ startDate: "2026-07-08", endDate: "2026-09-22" });
    expect(move("month", 1)).toEqual({ startDate: "2026-08-01", endDate: "2026-10-16" });
    expect(move("quarter", -1)).toEqual({ startDate: "2026-04-01", endDate: "2026-06-16" });
    expect(move("year", 1)).toEqual({ startDate: "2027-07-01", endDate: "2027-09-15" });
  });

  it("a month step from the 31st lands on the last day of February", () => {
    expect(nudgeBarDates("2026-01-31", "2026-02-10", "month", 1, false)).toEqual({
      startDate: "2026-02-28",
      endDate: "2026-03-10",
    });
  });

  it("resizes the end by one column and leaves the start", () => {
    expect(nudgeBarDates("2026-07-01", "2026-09-15", "month", -1, true)).toEqual({
      startDate: "2026-07-01",
      endDate: "2026-08-15",
    });
    expect(nudgeBarDates("2026-07-01", "2026-09-15", "week", 1, true)).toEqual({
      startDate: "2026-07-01",
      endDate: "2026-09-22",
    });
  });

  it("a resize never brings the end closer than a day after the start", () => {
    expect(nudgeBarDates("2026-08-01", "2026-08-20", "month", -1, true)).toEqual({
      startDate: "2026-08-01",
      endDate: "2026-08-02",
    });
  });
});
