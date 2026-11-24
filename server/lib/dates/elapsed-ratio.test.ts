import { describe, it, expect } from "vitest";
import { elapsedRatio } from "./elapsed-ratio";

describe("elapsedRatio", () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date("2026-01-11T00:00:00Z"); // 10-day period

  it("clamps to 0 before the period starts", () => {
    const before = new Date("2025-12-20T00:00:00Z");
    expect(elapsedRatio(start, end, before)).toBe(0);
  });

  it("returns the fractional position inside the period", () => {
    const mid = new Date("2026-01-06T00:00:00Z"); // 5 of 10 days
    expect(elapsedRatio(start, end, mid)).toBe(0.5);
  });

  it("clamps to 1 after the period ends", () => {
    const after = new Date("2026-02-01T00:00:00Z");
    expect(elapsedRatio(start, end, after)).toBe(1);
  });

  it("treats a zero-length period as already over", () => {
    expect(elapsedRatio(start, start, start)).toBe(1);
  });

  it("treats a negative-length period as already over", () => {
    expect(elapsedRatio(end, start, start)).toBe(1);
  });
});
