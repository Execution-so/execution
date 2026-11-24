import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startOfUtcMonth, utcMonthKey } from "./utc-month";

describe("utc month key from a +03:00 process", () => {
  let prevTz: string | undefined;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = "Asia/Amman";
  });
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });

  it("keys by the UTC month, not the server's local month", () => {
    // Control: the pin took. Amman is UTC+3 all year since 2022.
    expect(new Date(2026, 0, 1, 12).getTimezoneOffset()).toBe(-180);

    // 00:30 on Oct 1 in Amman is still Sep 30 in UTC.
    expect(utcMonthKey(new Date("2026-09-30T21:30:00Z"))).toBe("2026-09-01");
    expect(utcMonthKey(new Date("2026-10-01T00:00:00Z"))).toBe("2026-10-01");
    expect(utcMonthKey(new Date("2026-10-31T23:59:59Z"))).toBe("2026-10-01");
  });

  it("starts the month at 00:00 UTC", () => {
    expect(startOfUtcMonth(new Date("2026-10-16T12:00:00Z")).toISOString()).toBe(
      "2026-10-01T00:00:00.000Z",
    );
  });
});
