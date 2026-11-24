import { describe, it, expect } from "vitest";
import {
  isLaneInactive,
  laneLastActivity,
  partitionLanesByActivity,
} from "./lane-activity";
import type { Initiative, RoadmapSwimLane } from "@/hooks/use-api";

function makeInit(overrides: Partial<Initiative>): Initiative {
  return {
    id: "i-1",
    workspaceId: "w-1",
    teamId: "t-1",
    title: "Initiative",
    description: null,
    ownerId: "u-1",
    status: "in_progress",
    startDate: null,
    endDate: null,
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ownerName: null,
    ownerAvatarUrl: null,
    ...overrides,
  };
}

function makeLane(initiatives: Initiative[]): RoadmapSwimLane {
  return {
    keyResult: {
      id: "kr-1",
      objectiveId: "o-1",
      title: "KR",
      ownerId: "u-1",
      progressPercentage: "0",
      currentValue: "0",
      baseline: "0",
      target: "100",
      unit: "count",
      status: "on_track",
      createdAt: "",
      updatedAt: "",
      // The hook type is loose enough that extra fields are tolerated; cast keeps TS happy.
    } as unknown as RoadmapSwimLane["keyResult"],
    objectiveTitle: "Objective",
    objectiveId: "o-1",
    planName: "Plan",
    initiatives,
  };
}

const NOW = new Date("2026-05-01T12:00:00.000Z");
const RECENT = new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString(); // 5 days ago
const STALE = new Date(NOW.getTime() - 45 * 24 * 60 * 60 * 1000).toISOString(); // 45 days ago

describe("laneLastActivity", () => {
  it("returns null when the lane has no initiatives", () => {
    expect(laneLastActivity(makeLane([]), NOW)).toBeNull();
  });

  it("returns the most recent updatedAt across initiatives", () => {
    const lane = makeLane([
      makeInit({ id: "i-1", updatedAt: STALE }),
      makeInit({ id: "i-2", updatedAt: RECENT }),
    ]);
    expect(laneLastActivity(lane, NOW)?.toISOString()).toBe(RECENT);
  });

  it("falls back to createdAt when updatedAt is missing", () => {
    const lane = makeLane([
      makeInit({ id: "i-1", updatedAt: "" as unknown as string, createdAt: RECENT }),
    ]);
    // Empty-string updatedAt is invalid → falls through to createdAt.
    expect(laneLastActivity(lane, NOW)?.toISOString()).toBe(RECENT);
  });
});

describe("isLaneInactive", () => {
  it("treats lanes with recent activity as active", () => {
    const lane = makeLane([makeInit({ updatedAt: RECENT })]);
    expect(isLaneInactive(lane, NOW)).toBe(false);
  });

  it("treats lanes whose latest activity is older than 30d as inactive", () => {
    const lane = makeLane([makeInit({ updatedAt: STALE })]);
    expect(isLaneInactive(lane, NOW)).toBe(true);
  });

  it("treats empty lanes as inactive", () => {
    expect(isLaneInactive(makeLane([]), NOW)).toBe(true);
  });
});

describe("partitionLanesByActivity", () => {
  it("splits lanes into active and inactive while preserving input order", () => {
    const a = makeLane([makeInit({ id: "i-1", updatedAt: RECENT })]);
    const b = makeLane([makeInit({ id: "i-2", updatedAt: STALE })]);
    const c = makeLane([makeInit({ id: "i-3", updatedAt: RECENT })]);

    const { active, inactive } = partitionLanesByActivity([a, b, c], NOW);
    expect(active).toEqual([a, c]);
    expect(inactive).toEqual([b]);
  });
});
