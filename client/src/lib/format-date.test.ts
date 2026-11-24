import { describe, it, expect } from "vitest";
import { formatInUserTz } from "./format-date";

describe("formatInUserTz", () => {
  const isoUtcSummer = "2026-07-01T12:00:00Z"; // 12:00 UTC, summer

  it("formats in UTC when tz is null", () => {
    expect(formatInUserTz(isoUtcSummer, "yyyy-MM-dd HH:mm", null)).toBe("2026-07-01 12:00");
  });

  it("formats in Asia/Amman (UTC+3 in summer DST)", () => {
    expect(formatInUserTz(isoUtcSummer, "yyyy-MM-dd HH:mm", "Asia/Amman")).toBe("2026-07-01 15:00");
  });

  it("falls back to UTC on invalid tz", () => {
    expect(formatInUserTz(isoUtcSummer, "yyyy-MM-dd HH:mm", "Atlantis/Nope")).toBe("2026-07-01 12:00");
  });

  it("accepts a Date object too", () => {
    const d = new Date(isoUtcSummer);
    expect(formatInUserTz(d, "yyyy-MM-dd", "Asia/Amman")).toBe("2026-07-01");
  });
});
