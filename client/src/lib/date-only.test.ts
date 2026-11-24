import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { parseDateOnly, toDateOnly } from "./date-only";

// Pin the process timezone for a describe block. Node re-reads TZ on assignment.
function withTz(tz: string) {
  let prev: string | undefined;
  beforeAll(() => {
    prev = process.env.TZ;
    process.env.TZ = tz;
  });
  afterAll(() => {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  });
}

describe("parseDateOnly west of UTC (America/Los_Angeles)", () => {
  withTz("America/Los_Angeles");

  it("control: native Date reads a date-only string as UTC midnight, a day early", () => {
    expect(new Date("2026-07-01").getDate()).toBe(30);
  });

  it("returns local midnight on the same calendar day", () => {
    const d = parseDateOnly("2026-07-01");
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 6, 1, 0]);
  });

  it("still accepts a full ISO timestamp", () => {
    expect(parseDateOnly("2026-07-01T10:00:00.000Z").toISOString()).toBe("2026-07-01T10:00:00.000Z");
  });
});

describe("toDateOnly east of UTC (Asia/Amman)", () => {
  withTz("Asia/Amman");

  it("control: toISOString converts local midnight to UTC, a day early", () => {
    expect(new Date(2026, 6, 1).toISOString().slice(0, 10)).toBe("2026-06-30");
  });

  it("returns the local calendar date", () => {
    expect(toDateOnly(new Date(2026, 6, 1))).toBe("2026-07-01");
  });
});

describe("toDateOnly (any timezone)", () => {
  it("formats a date as YYYY-MM-DD with no time component", () => {
    expect(toDateOnly(new Date(2026, 5, 7, 14, 30))).toBe("2026-06-07");
  });

  it("zero-pads single-digit months and days", () => {
    expect(toDateOnly(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});
