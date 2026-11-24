import { describe, it, expect } from "vitest";
import { computeAutoStatus } from "../../storage";

// Fixed plan window so elapsed is deterministic. 2026-01-01 → 2026-12-31 is 364
// days; 2026-07-02 is day 182 → elapsed ≈ 0.5. `now` is passed explicitly, so no
// clock freezing is needed and there is no time-bomb.
const START = "2026-01-01";
const END = "2026-12-31";
const MID = new Date("2026-07-02T00:00:00Z"); // elapsed ≈ 0.5
const START_DAY = new Date("2026-01-01T00:00:00Z"); // elapsed = 0

describe("computeAutoStatus", () => {
  it("achieved when current reaches target (improving direction)", () => {
    expect(computeAutoStatus(0, 100, 100, START, END, MID)).toBe("achieved");
    expect(computeAutoStatus(0, 100, 120, START, END, MID)).toBe("achieved");
  });

  it("achieved in the reducing direction (e.g. churn 10 → 5)", () => {
    expect(computeAutoStatus(10, 5, 5, START, END, MID)).toBe("achieved");
    expect(computeAutoStatus(10, 5, 3, START, END, MID)).toBe("achieved");
  });

  it("on_track when progress >= elapsed", () => {
    // current 60 → progress 0.60 >= elapsed 0.5
    expect(computeAutoStatus(0, 100, 60, START, END, MID)).toBe("on_track");
  });

  it("at_risk when 0.7*elapsed <= progress < elapsed", () => {
    // current 40 → progress 0.40; elapsed 0.5; 0.40 >= 0.35 and < 0.5
    expect(computeAutoStatus(0, 100, 40, START, END, MID)).toBe("at_risk");
  });

  it("behind when progress < 0.7*elapsed", () => {
    // current 20 → progress 0.20 < 0.35
    expect(computeAutoStatus(0, 100, 20, START, END, MID)).toBe("behind");
  });

  it("at/below baseline mid-period reads behind (NOT not_started)", () => {
    expect(computeAutoStatus(0, 100, 0, START, END, MID)).toBe("behind"); // at baseline
    expect(computeAutoStatus(0, 100, -5, START, END, MID)).toBe("behind"); // regression (clamps to 0)
  });

  it("at baseline at the exact period start (elapsed 0) reads on_track", () => {
    expect(computeAutoStatus(0, 100, 0, START, END, START_DAY)).toBe("on_track");
  });

  it("reducing direction mid-progress (churn 10 → 5, current 7) on_track", () => {
    // calculateKRProgress(10,5,7) = (7-10)/(5-10)*100 = 60 → 0.60 >= 0.5
    expect(computeAutoStatus(10, 5, 7, START, END, MID)).toBe("on_track");
  });

  it("baseline === target: achieved if current >= target, else time-based", () => {
    expect(computeAutoStatus(50, 50, 50, START, END, MID)).toBe("achieved");
    expect(computeAutoStatus(50, 50, 40, START, END, MID)).toBe("behind"); // progress 0, elapsed 0.5
  });

  it("no plan dates: positive progress → on_track, zero progress → not_started", () => {
    expect(computeAutoStatus(0, 100, 30, null, null, MID)).toBe("on_track");
    expect(computeAutoStatus(0, 100, 0, null, null, MID)).toBe("not_started");
    // end <= start is also treated as no usable window
    expect(computeAutoStatus(0, 100, 30, END, START, MID)).toBe("on_track");
  });
});
