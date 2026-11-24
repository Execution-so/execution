import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  computeStatusCounts,
  driftByInitiative,
  filterInitiatives,
  isActiveDriftFinding,
  parseFilterParam,
  type InitiativeLite,
} from "./initiative-summary";
import type { DriftFinding, DriftFindingStatus } from "@/hooks/use-drift-radar";

function mkFinding(
  id: string,
  initiativeId: string | null,
  status: DriftFindingStatus,
): DriftFinding {
  return {
    id,
    workspaceId: "ws",
    initiativeId,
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
    claim: "x",
    evidence: [],
    suggestedAction: null,
    status,
    snoozedUntil: null,
    periodStart: "2026-01-01",
    periodEnd: "2026-01-31",
    computedAt: "2026-01-01",
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  };
}

describe("isActiveDriftFinding", () => {
  it.each<DriftFindingStatus>(["new", "acknowledged", "snoozed"])(
    "treats %s as active",
    (status) => {
      expect(isActiveDriftFinding({ status })).toBe(true);
    },
  );

  it.each<DriftFindingStatus>(["resolved", "accepted"])(
    "treats %s as inactive (user already decided)",
    (status) => {
      expect(isActiveDriftFinding({ status })).toBe(false);
    },
  );
});

describe("computeStatusCounts", () => {
  const initiatives: InitiativeLite[] = [
    { id: "i1", status: "in_progress" },
    { id: "i2", status: "in_progress" },
    { id: "i3", status: "not_started" },
    { id: "i4", status: "blocked" },
    { id: "i5", status: "completed" },
    { id: "i6", status: "cancelled" }, // excluded from total
  ];

  it("counts each status bucket and excludes cancelled from total", () => {
    const counts = computeStatusCounts(initiatives);
    expect(counts).toEqual({
      active: 2,
      planned: 1,
      blocked: 1,
      drifting: 0,
      completed: 1,
      overdue: 0, // none of the fixtures set endDate
      total: 5, // 6 minus the cancelled one
    });
  });

  it("counts drifting as a cross-cutting concern (active + drifting)", () => {
    const findings = [
      mkFinding("f1", "i1", "new"), // i1 is active AND drifting
      mkFinding("f2", "i4", "acknowledged"), // i4 is blocked AND drifting
    ];
    const counts = computeStatusCounts(initiatives, findings);
    expect(counts.active).toBe(2); // unchanged — drifting doesn't reduce active
    expect(counts.blocked).toBe(1);
    expect(counts.drifting).toBe(2);
  });

  it("ignores resolved/accepted findings (those are user-decided)", () => {
    const findings = [
      mkFinding("f1", "i1", "resolved"),
      mkFinding("f2", "i2", "accepted"),
    ];
    expect(computeStatusCounts(initiatives, findings).drifting).toBe(0);
  });

  it("dedupes when one initiative has multiple active findings", () => {
    const findings = [
      mkFinding("f1", "i1", "new"),
      mkFinding("f2", "i1", "snoozed"),
      mkFinding("f3", "i1", "acknowledged"),
    ];
    expect(computeStatusCounts(initiatives, findings).drifting).toBe(1);
  });

  it("ignores findings without an initiativeId (objective-level)", () => {
    const findings = [mkFinding("f1", null, "new")];
    expect(computeStatusCounts(initiatives, findings).drifting).toBe(0);
  });

  it("returns all-zero counts for an empty input", () => {
    expect(computeStatusCounts([])).toEqual({
      active: 0,
      planned: 0,
      blocked: 0,
      drifting: 0,
      completed: 0,
      overdue: 0,
      total: 0,
    });
  });
});

// fails_when=a drifting row names a milder finding than the worst one, miscounts the rest, or counts a finding the user already decided on
describe("driftByInitiative", () => {
  it("gives each drifting initiative its active finding's claim", () => {
    const drifts = driftByInitiative([
      { ...mkFinding("a", "i1", "new"), claim: "No check-in for 21 days." },
      { ...mkFinding("b", "i2", "snoozed"), claim: "Owner has not been active." },
    ]);
    expect(Array.from(drifts)).toEqual([
      ["i1", "No check-in for 21 days."],
      ["i2", "Owner has not been active."],
    ]);
  });

  it("leaves out resolved and accepted findings, and findings on no initiative", () => {
    const drifts = driftByInitiative([
      mkFinding("resolved", "i1", "resolved"),
      mkFinding("accepted", "i2", "accepted"),
      mkFinding("kr-anchored", null, "new"),
      mkFinding("open", "i3", "acknowledged"),
    ]);
    expect(Array.from(drifts.keys())).toEqual(["i3"]);
  });
});

describe("filterInitiatives", () => {
  const items = [
    { id: "i1", title: "Finish corporate website", status: "in_progress" },
    { id: "i2", title: "Finalize Q2 budget", status: "not_started" },
    { id: "i3", title: "Decide on LLM", status: "in_progress" },
    { id: "i4", title: "GDPR audit prep", status: "blocked" },
    { id: "i5", title: "Done shipping", status: "completed" },
  ];

  it('returns the full list for filter "All" with no search', () => {
    expect(filterInitiatives(items, "All", "").length).toBe(5);
  });

  it("narrows to in_progress for Active", () => {
    const out = filterInitiatives(items, "Active", "");
    expect(out.map((x) => x.id)).toEqual(["i1", "i3"]);
  });

  it("narrows to not_started for Planned", () => {
    const out = filterInitiatives(items, "Planned", "");
    expect(out.map((x) => x.id)).toEqual(["i2"]);
  });

  it("narrows to blocked for Blocked", () => {
    expect(filterInitiatives(items, "Blocked", "").map((x) => x.id)).toEqual([
      "i4",
    ]);
  });

  it("narrows to completed for Completed", () => {
    expect(filterInitiatives(items, "Completed", "").map((x) => x.id)).toEqual([
      "i5",
    ]);
  });

  it("does case-insensitive substring matching on title", () => {
    expect(filterInitiatives(items, "All", "FINish").map((x) => x.id)).toEqual([
      "i1",
    ]);
  });

  it("combines status filter AND search", () => {
    const out = filterInitiatives(items, "Active", "llm");
    expect(out.map((x) => x.id)).toEqual(["i3"]);
  });

  it("returns empty when search matches nothing", () => {
    expect(filterInitiatives(items, "All", "nothing matches this")).toEqual([]);
  });

  it("trims whitespace-only search to mean no search", () => {
    expect(filterInitiatives(items, "All", "   ").length).toBe(5);
  });
});

describe("filterInitiatives - Overdue (TZ-pinned: Asia/Amman)", () => {
  let prevTz: string | undefined;
  // Built inside beforeAll, not at describe time: a top-level `new Date(...)`
  // runs during collection, BEFORE the TZ pin, so CI (UTC) read 2026-07-15.
  let now: Date;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = "Asia/Amman";
    now = new Date(2026, 6, 15);
  });
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });

  it("control: a naive UTC read of `now` lands on the day before", () => {
    // Proves the TZ pin actually took effect - without it this would be a
    // no-op assertion. Same pattern as date-only.test.ts.
    expect(now.toISOString().slice(0, 10)).toBe("2026-07-14");
  });

  const items = [
    { id: "i1", title: "Overdue by one day", status: "in_progress", endDate: "2026-07-14" },
    { id: "i2", title: "Due today", status: "in_progress", endDate: "2026-07-15" },
    { id: "i3", title: "Completed but past due", status: "completed", endDate: "2026-07-01" },
    { id: "i4", title: "Cancelled but past due", status: "cancelled", endDate: "2026-07-01" },
    { id: "i5", title: "No end date", status: "blocked", endDate: null },
  ];

  it("matches only the row that is overdue and neither completed nor cancelled", () => {
    expect(filterInitiatives(items, "Overdue", "", now).map((i) => i.id)).toEqual(["i1"]);
  });

  it("computeStatusCounts.overdue agrees with the filter", () => {
    expect(computeStatusCounts(items, [], now).overdue).toBe(1);
  });
});

describe("parseFilterParam", () => {
  it("maps 'overdue' to Overdue regardless of case", () => {
    expect(parseFilterParam("overdue")).toBe("Overdue");
    expect(parseFilterParam("Overdue")).toBe("Overdue");
    expect(parseFilterParam("OVERDUE")).toBe("Overdue");
  });

  it("accepts the other filter values case-insensitively", () => {
    expect(parseFilterParam("blocked")).toBe("Blocked");
    expect(parseFilterParam("COMPLETED")).toBe("Completed");
  });

  it("falls back to All for missing or unrecognized values", () => {
    expect(parseFilterParam(null)).toBe("All");
    expect(parseFilterParam(undefined)).toBe("All");
    expect(parseFilterParam("bogus")).toBe("All");
  });
});
