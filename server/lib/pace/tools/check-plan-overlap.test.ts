import { describe, it, expect } from "vitest";
import { findOverlappingPlansPure } from "./check-plan-overlap";

const plans = [
  { id: "p1", name: "Q1 Growth", teamId: "t1", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" },
  { id: "p2", name: "Q2 Growth", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30" },
  { id: "p3", name: "Engineering Q2", teamId: "t2", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30" },
];

describe("findOverlappingPlansPure", () => {
  it("finds plans overlapping the proposed window on the same team", () => {
    const result = findOverlappingPlansPure({ plans, teamId: "t1", startDate: "2026-05-01", endDate: "2026-07-31" });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("p2");
  });

  it("excludes plans on other teams", () => {
    const result = findOverlappingPlansPure({ plans, teamId: "t1", startDate: "2026-04-01", endDate: "2026-06-30" });
    expect(result.map((p) => p.id)).toEqual(["p2"]);
  });

  it("returns empty when no plans overlap", () => {
    const result = findOverlappingPlansPure({ plans, teamId: "t1", startDate: "2027-01-01", endDate: "2027-03-31" });
    expect(result).toEqual([]);
  });

  it("treats touching boundaries as overlap", () => {
    const result = findOverlappingPlansPure({ plans, teamId: "t1", startDate: "2026-03-31", endDate: "2026-05-31" });
    expect(result.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("handles partial overlap at the front edge", () => {
    const result = findOverlappingPlansPure({ plans, teamId: "t2", startDate: "2026-03-15", endDate: "2026-04-15" });
    expect(result.map((p) => p.id)).toEqual(["p3"]);
  });

  // Patch #17 (2026-05-08, Codex MEDIUM): status filter must exclude
  // archived/completed/draft plans — the tool description says "active plans"
  // but the original implementation didn't enforce that.
  it("excludes archived plans (Patch #17)", () => {
    const plansWithStatus = [
      { id: "p_active", name: "Live Q2", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30", status: "active" },
      { id: "p_archived", name: "Old Q2", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30", status: "archived" },
      { id: "p_completed", name: "Done Q2", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30", status: "completed" },
      { id: "p_draft", name: "Draft Q2", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30", status: "draft" },
    ];
    const result = findOverlappingPlansPure({
      plans: plansWithStatus,
      teamId: "t1",
      startDate: "2026-05-01",
      endDate: "2026-07-31",
    });
    expect(result.map((p) => p.id)).toEqual(["p_active"]);
  });

  it("includes on_track and at_risk plans (still 'in flight')", () => {
    const plansWithStatus = [
      { id: "p_otrk", name: "On Track Q2", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30", status: "on_track" },
      { id: "p_arsk", name: "At Risk Q2", teamId: "t1", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30", status: "at_risk" },
    ];
    const result = findOverlappingPlansPure({
      plans: plansWithStatus,
      teamId: "t1",
      startDate: "2026-05-01",
      endDate: "2026-07-31",
    });
    expect(result.map((p) => p.id).sort()).toEqual(["p_arsk", "p_otrk"]);
  });
});
