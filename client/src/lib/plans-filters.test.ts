import { describe, it, expect } from "vitest";
import {
  applyInsightFilter,
  applySearchFilter,
  applyStatusFilter,
  colorForPlan,
  computeDriftingPlanIds,
  computeHeaderTotals,
  computeStatusCounts,
  formatPlanDateRange,
  STALE_DAYS_THRESHOLD,
  statusToLabel,
  statusToTone,
  type PlanFilterContext,
  type PlanWithObjectives,
} from "./plans-filters";
import type { Plan, Initiative } from "@/hooks/use-api";
import type { DriftFinding } from "@/hooks/use-drift-radar";

function makePlan(overrides: Partial<Plan> & { id: string; name: string; status?: string }): Plan {
  return {
    id: overrides.id,
    workspaceId: "w1",
    parentPlanId: null,
    teamId: null,
    name: overrides.name,
    description: null,
    ownerId: "u1",
    timePeriodStart: "2026-01-01",
    timePeriodEnd: "2026-12-31",
    status: overrides.status ?? "active",
    visibility: "team",
    progressPercentage: "0",
    orderIndex: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  } as Plan;
}

function makeFinding(overrides: Partial<DriftFinding> & { id: string }): DriftFinding {
  return {
    id: overrides.id,
    workspaceId: "w1",
    initiativeId: "i1",
    objectiveId: null,
    signalType: "composite",
    driftScore: "75",
    severity: "medium",
    signalBreakdown: {
      goal: 0,
      execution: 0,
      momentum: 0,
      ownerEngagement: 0,
      focus: null,
    },
    signalAgreementCount: 1,
    claim: "claim",
    evidence: [],
    suggestedAction: null,
    status: "new",
    snoozedUntil: null,
    periodStart: "2026-04-01",
    periodEnd: "2026-04-30",
    computedAt: "2026-04-30T00:00:00Z",
    createdAt: "2026-04-30T00:00:00Z",
    updatedAt: "2026-04-30T00:00:00Z",
    ...overrides,
  };
}

function emptyCtx(): PlanFilterContext {
  return {
    driftingPlanIds: new Set(),
    daysSinceLastCheckinByPlan: new Map(),
    checkinCountByPlan: new Map(),
  };
}

describe("computeDriftingPlanIds", () => {
  it("maps initiative-level findings up to their plan ids", () => {
    const findings = [
      makeFinding({ id: "f1", initiativeId: "i1", status: "new" }),
      makeFinding({ id: "f2", initiativeId: "i2", status: "new" }),
    ];
    const initToPlan = new Map([
      ["i1", "p1"],
      ["i2", "p2"],
    ]);
    const result = computeDriftingPlanIds(findings, initToPlan);
    expect(result.size).toBe(2);
    expect(result.has("p1")).toBe(true);
    expect(result.has("p2")).toBe(true);
  });

  it("ignores resolved/accepted findings and unmapped initiatives", () => {
    const findings = [
      makeFinding({ id: "f1", initiativeId: "i1", status: "resolved" }),
      makeFinding({ id: "f2", initiativeId: "i2", status: "accepted" }),
      makeFinding({ id: "f3", initiativeId: "i-orphan", status: "new" }),
    ];
    const initToPlan = new Map([["i1", "p1"]]);
    const result = computeDriftingPlanIds(findings, initToPlan);
    expect(result.size).toBe(0);
  });

  // C9 (codex): customer_signal findings have initiativeId=null; the attached
  // keyResult.planId carries the plan route and must mark that plan as drifting.
  it("C9: CS finding with initiativeId null marks plan via keyResult.planId", () => {
    const csRawFinding = {
      ...makeFinding({ id: "cs-f1", status: "new" }),
      initiativeId: null,
      signalType: "customer_signal" as const,
      keyResult: { id: "kr1", title: "KR Title", planId: "p1" },
    };
    const result = computeDriftingPlanIds([csRawFinding], new Map());
    expect(result.has("p1")).toBe(true);
    expect(result.size).toBe(1);
  });

  it("C9 regression: composite finding (initiativeId set) still uses initiative→plan mapping", () => {
    const compositeFinding = makeFinding({ id: "comp-f1", initiativeId: "i1", status: "new" });
    const initToPlan = new Map([["i1", "p2"]]);
    const result = computeDriftingPlanIds([compositeFinding], initToPlan);
    expect(result.has("p2")).toBe(true);
    expect(result.size).toBe(1);
  });

  it("C9: resolved CS finding is not included even when keyResult.planId is set", () => {
    const csResolved = {
      ...makeFinding({ id: "cs-f2", status: "resolved" }),
      initiativeId: null,
      signalType: "customer_signal" as const,
      keyResult: { id: "kr2", title: "KR", planId: "p-should-not-appear" },
    };
    const result = computeDriftingPlanIds([csResolved], new Map());
    expect(result.size).toBe(0);
  });
});

describe("applyInsightFilter", () => {
  const plans = [
    makePlan({ id: "p1", name: "A", status: "active" }),
    makePlan({ id: "p2", name: "B", status: "at_risk" }),
    makePlan({ id: "p3", name: "C", status: "behind" }),
  ];

  it("returns the original list when filter is null", () => {
    expect(applyInsightFilter(plans, null, emptyCtx())).toEqual(plans);
  });

  it("filters to drifting plans", () => {
    const ctx = emptyCtx();
    ctx.driftingPlanIds.add("p2");
    expect(applyInsightFilter(plans, "drifting", ctx).map((p) => p.id)).toEqual(["p2"]);
  });

  it("filters to at_risk + behind for atRisk", () => {
    const filtered = applyInsightFilter(plans, "atRisk", emptyCtx());
    expect(filtered.map((p) => p.id).sort()).toEqual(["p2", "p3"]);
  });

  it("filters to stale plans (newest checkin older than threshold)", () => {
    const ctx = emptyCtx();
    ctx.daysSinceLastCheckinByPlan.set("p1", 5);
    ctx.daysSinceLastCheckinByPlan.set("p2", STALE_DAYS_THRESHOLD + 1);
    ctx.daysSinceLastCheckinByPlan.set("p3", null);
    expect(applyInsightFilter(plans, "stale", ctx).map((p) => p.id)).toEqual(["p2"]);
  });

  it("filters to plans with zero check-ins", () => {
    const ctx = emptyCtx();
    ctx.checkinCountByPlan.set("p1", 5);
    ctx.checkinCountByPlan.set("p2", 0);
    // p3 has no entry - defaults to 0
    const result = applyInsightFilter(plans, "noCheckins", ctx).map((p) => p.id);
    expect(result.sort()).toEqual(["p2", "p3"]);
  });
});

describe("applyStatusFilter", () => {
  const plans = [
    makePlan({ id: "p1", name: "A", status: "active" }),
    makePlan({ id: "p2", name: "B", status: "at_risk" }),
    makePlan({ id: "p3", name: "C", status: "draft" }),
  ];

  it("passes through for 'all'", () => {
    expect(applyStatusFilter(plans, "all")).toEqual(plans);
  });

  it("filters to a single status", () => {
    expect(applyStatusFilter(plans, "draft").map((p) => p.id)).toEqual(["p3"]);
    expect(applyStatusFilter(plans, "at_risk").map((p) => p.id)).toEqual(["p2"]);
  });
});

describe("applySearchFilter", () => {
  const plans = [
    makePlan({ id: "p1", name: "Annual Strategy" }),
    makePlan({ id: "p2", name: "Q2 Engineering" }),
  ];

  it("returns all plans on empty query", () => {
    expect(applySearchFilter(plans, "")).toEqual(plans);
    expect(applySearchFilter(plans, "   ")).toEqual(plans);
  });

  it("matches substring case-insensitively", () => {
    expect(applySearchFilter(plans, "engineering").map((p) => p.id)).toEqual(["p2"]);
    expect(applySearchFilter(plans, "STRAT").map((p) => p.id)).toEqual(["p1"]);
  });
});

describe("computeStatusCounts", () => {
  it("buckets behind into at_risk and counts all statuses", () => {
    const plans = [
      makePlan({ id: "p1", name: "A", status: "active" }),
      makePlan({ id: "p2", name: "B", status: "draft" }),
      makePlan({ id: "p3", name: "C", status: "at_risk" }),
      makePlan({ id: "p4", name: "D", status: "behind" }),
      makePlan({ id: "p5", name: "E", status: "archived" }),
      makePlan({ id: "p6", name: "F", status: "on_track" }),
    ];
    expect(computeStatusCounts(plans)).toEqual({
      all: 6,
      active: 2, // active + on_track
      draft: 1,
      at_risk: 2, // at_risk + behind
      archived: 1,
    });
  });
});

describe("computeHeaderTotals", () => {
  it("sums KRs from nested objectives and counts initiatives", () => {
    const plans: PlanWithObjectives[] = [
      {
        ...makePlan({ id: "p1", name: "A" }),
        objectives: [
          { keyResults: [{}, {}] as never },
          { keyResults: [{}] as never },
        ],
      },
      {
        ...makePlan({ id: "p2", name: "B" }),
        objectives: [{ keyResults: [{}] as never }],
      },
    ];
    const initiatives = [{}, {}, {}] as Initiative[];
    expect(computeHeaderTotals({ plans, initiatives })).toEqual({
      plans: 2,
      krs: 4,
      initiatives: 3,
    });
  });

  it("handles plans with no objectives", () => {
    const plans = [{ ...makePlan({ id: "p1", name: "A" }) } as PlanWithObjectives];
    expect(computeHeaderTotals({ plans, initiatives: [] })).toEqual({
      plans: 1,
      krs: 0,
      initiatives: 0,
    });
  });
});

describe("statusToTone + statusToLabel", () => {
  it("maps key statuses to expected tones", () => {
    expect(statusToTone("active")).toBe("green");
    expect(statusToTone("at_risk")).toBe("amber");
    expect(statusToTone("behind")).toBe("red");
    expect(statusToTone("completed")).toBe("violet");
    expect(statusToTone("draft")).toBe("neutral");
  });
  it("formats labels nicely", () => {
    expect(statusToLabel("at_risk")).toBe("At risk");
    expect(statusToLabel("on_track")).toBe("On track");
    expect(statusToLabel("draft")).toBe("Draft");
  });
});

describe("colorForPlan", () => {
  it("returns the same color for the same plan id", () => {
    const p = makePlan({ id: "abc-123", name: "X" });
    expect(colorForPlan(p)).toBe(colorForPlan(p));
  });
  it("returns a hex color", () => {
    const p = makePlan({ id: "xyz", name: "X" });
    expect(colorForPlan(p)).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });
});

describe("formatPlanDateRange", () => {
  it("collapses the year when start and end share it", () => {
    expect(formatPlanDateRange("2026-04-01", "2026-06-30")).toBe("Apr - Jun 2026");
  });
  it("includes both years when they differ", () => {
    expect(formatPlanDateRange("2026-10-01", "2027-01-31")).toMatch(/Oct 2026 - Jan 2027/);
  });
});
