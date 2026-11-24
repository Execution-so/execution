import { describe, expect, it } from "vitest";
import { plansProgressFromRows } from "./storage";

type Row = Parameters<typeof plansProgressFromRows>[0][number];

/** One (objective, key result) row; `now` is the key result's current value. */
function kr(planId: string, objectiveId: string, baseline: number, target: number, now: number): Row {
  return {
    planId,
    objectiveId,
    krId: `${objectiveId}-${baseline}-${target}-${now}`,
    weight: "1.0",
    baseline: String(baseline),
    target: String(target),
    currentValue: String(now),
    status: "on_track",
  };
}

describe("plansProgressFromRows", () => {
  it("is the mean of the objectives' progress, as plan detail shows it", () => {
    const rows = [
      // Objective 1: 57%, 38%, 65% -> 54 (rounded mean)
      kr("p", "o1", 9, 2, 5), kr("p", "o1", 34, 60, 44), kr("p", "o1", 0, 40, 26),
      // Objective 2: 21%, 58%, 44% -> 41
      kr("p", "o2", 96, 110, 99), kr("p", "o2", 0, 12, 7), kr("p", "o2", 3.1, 1.5, 2.4),
      // Objective 3: 63%, 40%, 0% -> 34
      kr("p", "o3", 0, 8, 5), kr("p", "o3", 820, 300, 610), kr("p", "o3", 22, 10, 22),
    ];
    // (54 + 41 + 34) / 3 = 43
    expect(plansProgressFromRows(rows).get("p")).toBe("43");
  });

  it("counts an objective with no key results as 0, and does not drop it from the mean", () => {
    const rows: Row[] = [
      kr("p", "o1", 0, 100, 80),
      { planId: "p", objectiveId: "o2", krId: null, weight: null, baseline: null, target: null, currentValue: null, status: null },
    ];
    expect(plansProgressFromRows(rows).get("p")).toBe("40");
  });

  it("keeps plans apart, and has no entry for a plan with no objectives", () => {
    const progress = plansProgressFromRows([kr("a", "oa", 0, 10, 10), kr("b", "ob", 0, 10, 1)]);
    expect(progress.get("a")).toBe("100");
    expect(progress.get("b")).toBe("10");
    expect(progress.has("c")).toBe(false);
  });

  // fails_when=a Key Result nobody measured yet counts as 0% and drags its objective and plan down
  it("leaves a Key Result with no baseline out of its objective's mean", () => {
    const unmeasured: Row = { ...kr("p", "o", 0, 900, 0), krId: "o-unmeasured", baseline: null, currentValue: null, status: "not_started" };
    expect(plansProgressFromRows([kr("p", "o", 0, 100, 50), unmeasured]).get("p")).toBe("50");
    expect(plansProgressFromRows([unmeasured]).get("p")).toBe("0");
  });

  it("weights key results inside an objective", () => {
    const heavy: Row = { ...kr("p", "o", 0, 100, 100), weight: "3.0" };
    expect(plansProgressFromRows([heavy, kr("p", "o", 0, 100, 0)]).get("p")).toBe("75");
  });
});
