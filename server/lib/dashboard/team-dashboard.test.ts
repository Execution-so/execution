import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeVelocityDelta } from "./team-dashboard";

describe("computeVelocityDelta", () => {
  it("returns flat trend and 0% delta when previous is 0 and current is 0", () => {
    expect(computeVelocityDelta(0, 0)).toEqual({ deltaPct: 0, trend: "flat" });
  });

  it("returns up trend with 0% delta when previous is 0 and current is positive", () => {
    expect(computeVelocityDelta(10, 0)).toEqual({ deltaPct: 0, trend: "up" });
  });

  it("returns up trend for gains greater than 2%", () => {
    expect(computeVelocityDelta(110, 100)).toEqual({ deltaPct: 10, trend: "up" });
  });

  it("returns down trend for losses greater than 2%", () => {
    expect(computeVelocityDelta(80, 100)).toEqual({ deltaPct: -20, trend: "down" });
  });

  it("returns flat for near-zero changes", () => {
    expect(computeVelocityDelta(101, 100)).toEqual({ deltaPct: 1, trend: "flat" });
    expect(computeVelocityDelta(99, 100)).toEqual({ deltaPct: -1, trend: "flat" });
  });

  it("rounds the delta to an integer", () => {
    expect(computeVelocityDelta(133, 100).deltaPct).toBe(33);
  });
});

describe("computeVelocityDelta — sparkline consistency", () => {
  it("treats the last sparkline point as current and the previous as previous", () => {
    const sparkline = [10, 20, 30, 40];
    const current = sparkline[sparkline.length - 1];
    const previous = sparkline[sparkline.length - 2];
    expect(computeVelocityDelta(current, previous)).toEqual({ deltaPct: 33, trend: "up" });
  });
});

// ---------------------------------------------------------------------------
// computeTeamDashboard orchestrator
// ---------------------------------------------------------------------------
// computeTeamDashboard issues several sequential, unnamed db.select() calls
// (not routed through named storage helpers). Copying the FIFO-queue pattern
// from server/lib/pace/kr-detail-narrative/staleness-trigger.test.ts, we
// model Drizzle's fluent builder as a thenable that dequeues the next queued
// result-set on every await, in call order.

let resultQueue: any[][] = [];
function makeBuilder() {
  const builder: any = {
    from: () => builder,
    innerJoin: () => builder,
    leftJoin: () => builder,
    where: () => builder,
    limit: () => builder,
    orderBy: () => builder,
    then: (resolve: (v: any) => void) => resolve(resultQueue.shift() ?? []),
  };
  return builder;
}

vi.mock("../../db", () => ({
  db: { select: () => makeBuilder() },
}));

const mockGetTeamDashboardBreakdown = vi.fn();
const mockListDriftFindings = vi.fn();
const mockListStrategyEventsByTeam = vi.fn();

vi.mock("../../storage", () => ({
  getTeamDashboardBreakdown: (...args: unknown[]) => mockGetTeamDashboardBreakdown(...args),
  listDriftFindings: (...args: unknown[]) => mockListDriftFindings(...args),
  listStrategyEventsByTeam: (...args: unknown[]) => mockListStrategyEventsByTeam(...args),
}));

import { computeTeamDashboard } from "./team-dashboard";

describe("computeTeamDashboard", () => {
  beforeEach(() => {
    resultQueue = [];
    mockGetTeamDashboardBreakdown.mockResolvedValue({
      teams: [{ blockedInitiatives: 2, completedInitiatives: 5 }],
      timeToImpact: { checkinCompliancePercent: 80, avgInitiativeCycleTimeDays: 10 },
      pathways: [],
    });
    mockListDriftFindings.mockResolvedValue([{ id: "d1" }, { id: "d2" }]);
    mockListStrategyEventsByTeam.mockResolvedValue([{ id: "e1" }]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("computes the full shape for one small team with no active plans and no userId", async () => {
    // Sequential db.select() calls, in the order computeTeamDashboard issues
    // them for a team with zero active plans (skips the objectives/KRs/
    // predictions/initiatives/velocity-snapshot branches entirely):
    //   1. team row lookup, 2. member count, 3. active plans (empty).
    resultQueue = [
      [{ id: "team1", workspaceId: "ws1", name: "Team One", color: "#111111" }],
      [{ count: 3 }],
      [],
    ];

    const result = await computeTeamDashboard("ws1", "team1");

    expect(result.team).toEqual({
      id: "team1",
      name: "Team One",
      color: "#111111",
      memberCount: 3,
      planCount: 0,
      daysRemaining: null,
      forecastFinalPct: null,
    });
    expect(result.keyResults).toEqual([]);
    expect(result.initiativeCounts).toEqual({ active: 0, blocked: 2, planned: 0, completed: 5 });
    expect(result.drift).toEqual({ items: [{ id: "d1" }, { id: "d2" }], count: 2 });
    expect(result.recentActivity).toEqual({ items: [{ id: "e1" }], count: 1 });
    expect(result.velocity).toEqual({ current: 0, deltaPct: 0, trend: "flat", sparkline: [] });
    expect(result.yourInitiatives).toEqual([]);
    expect(result.ownerStats).toEqual({ ownedKrs: 0, ownedInitiatives: 0, updatesDue: 0 });
  });

  it("throws when the team is not found in the workspace", async () => {
    resultQueue = [[]]; // team row lookup returns nothing
    await expect(computeTeamDashboard("ws1", "missing-team")).rejects.toThrow(
      /not found in workspace/
    );
  });
});
