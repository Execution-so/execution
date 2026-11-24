import { describe, it, expect } from "vitest";
import { computeKrProgress, computeBand, daysUntil } from "./quarter-health";

describe("computeKrProgress", () => {
  it("returns 0 when baseline equals target", () => {
    expect(computeKrProgress(10, 10, 10)).toBe(0);
  });

  it("returns 50 when current is halfway", () => {
    expect(computeKrProgress(0, 50, 100)).toBe(50);
  });

  it("clamps below 0 to 0", () => {
    expect(computeKrProgress(0, -10, 100)).toBe(0);
  });

  it("clamps above 100 to 100", () => {
    expect(computeKrProgress(0, 200, 100)).toBe(100);
  });

  it("handles inverted direction (target < baseline) by clamping to 0 for unchanged value", () => {
    // baseline=100, target=50: reducing metric. current=100 means no progress → 0.
    expect(computeKrProgress(100, 100, 50)).toBe(0);
  });

  it("handles 100% progress correctly", () => {
    expect(computeKrProgress(0, 100, 100)).toBe(100);
  });

  it("handles non-zero baseline", () => {
    // baseline=20, target=120, current=70 → (70-20)/(120-20) = 50%
    expect(computeKrProgress(20, 70, 120)).toBe(50);
  });
});

describe("computeBand", () => {
  it("returns green for exactly 70", () => {
    expect(computeBand(70)).toBe("green");
  });

  it("returns green for above 70", () => {
    expect(computeBand(85)).toBe("green");
    expect(computeBand(100)).toBe("green");
  });

  it("returns amber for exactly 40", () => {
    expect(computeBand(40)).toBe("amber");
  });

  it("returns amber for 40–69 range", () => {
    expect(computeBand(55)).toBe("amber");
    expect(computeBand(69)).toBe("amber");
  });

  it("returns red for below 40", () => {
    expect(computeBand(0)).toBe("red");
    expect(computeBand(39)).toBe("red");
  });
});

describe("daysUntil", () => {
  it("returns 0 for null", () => {
    expect(daysUntil(null)).toBe(0);
  });

  it("returns 0 for past dates", () => {
    expect(daysUntil(new Date(Date.now() - 5 * 86400000))).toBe(0);
  });

  it("returns a positive integer for future dates (Date object)", () => {
    const days = daysUntil(new Date(Date.now() + 10 * 86400000));
    expect(days).toBeGreaterThanOrEqual(9);
    expect(days).toBeLessThanOrEqual(10);
  });

  it("accepts string dates", () => {
    const future = new Date(Date.now() + 3 * 86400000).toISOString();
    const days = daysUntil(future);
    expect(days).toBeGreaterThanOrEqual(2);
    expect(days).toBeLessThanOrEqual(3);
  });
});
