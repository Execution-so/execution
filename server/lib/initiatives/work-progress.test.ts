import { describe, it, expect } from "vitest";
import { computeWorkProgress } from "./work-progress";

const row = (progressPercentage: string, weight: string, status = "in_progress") => ({
  status,
  progressPercentage,
  weight,
});

describe("computeWorkProgress", () => {
  it("weights each initiative's progress", () => {
    // (3 * 80 + 1 * 0) / 4 = 60, where a plain average would be 40.
    expect(computeWorkProgress([row("80", "3"), row("0", "1")])).toBe(60);
  });

  it("leaves a cancelled initiative out", () => {
    expect(computeWorkProgress([row("80", "1"), row("0", "5", "cancelled")])).toBe(80);
  });

  it("a weight of 0 counts for nothing", () => {
    expect(computeWorkProgress([row("80", "1"), row("0", "0")])).toBe(80);
  });

  it("is null when every weight is 0", () => {
    expect(computeWorkProgress([row("80", "0"), row("20", "0")])).toBeNull();
  });

  it("is null, not 0, when no initiative is linked or every one is cancelled", () => {
    expect(computeWorkProgress([])).toBeNull();
    expect(computeWorkProgress([row("50", "1", "cancelled")])).toBeNull();
  });
});
