import { describe, expect, it } from "vitest";
import { filterWork } from "./PersonalFilters";
import type { RoadmapSwimLane, Initiative, InitiativeDependency } from "@/hooks/use-api";

const owned = {
  id: "own",
  title: "Checkout",
  ownerId: "me",
  status: "blocked",
  startDate: "2026-04-01",
  endDate: "2026-05-01",
} as Initiative;
const assigned = {
  ...owned,
  id: "assigned",
  title: "Refunds",
  ownerId: "other",
  assignees: [{ userId: "me", fullName: "My name", avatarUrl: null }],
};
const other = { ...owned, id: "other", ownerId: "other", status: "in_progress" } as Initiative;
const lane = {
  objectiveId: "obj",
  objectiveTitle: "Grow",
  planName: "2026",
  keyResult: { id: "kr", title: "Retention" },
  initiatives: [owned, assigned, other],
} as RoadmapSwimLane;
const edges = [{ fromInitiativeId: "assigned", toInitiativeId: "own" }] as InitiativeDependency[];
describe("personal roadmap filters", () => {
  it("includes the owner and assignee, deduplicates and keeps the original lanes intact", () => {
    const result = filterWork([lane, lane], [assigned, other], edges, { mine: true }, "me");
    expect(result.lanes.flatMap((l) => l.initiatives.map((i) => i.id))).toEqual(["own", "assigned"]);
    expect(result.unlinked).toEqual([assigned]);
    expect(lane.initiatives).toHaveLength(3);
  });
  it("intersects dates inclusively with ownership, goals, dependencies, status and case-insensitive search", () => {
    const filters = {
      from: "2026-05-01",
      to: "2026-05-09",
      blocked: true,
      dependencies: true,
      owner: "other",
      assignee: "me",
      keyResult: "kr",
      objective: "obj",
      search: "RETENTION",
    };
    const run = (overrides: object) =>
      filterWork([lane], [], edges, { ...filters, ...overrides }, "me").lanes.flatMap((l) => l.initiatives);
    expect(run({})).toEqual([assigned]);
    for (const filter of [
      { from: "2026-05-02" },
      { keyResult: "deleted" },
      { objective: "wrong" },
      { assignee: "other" },
      { search: "checkout" },
    ])
      expect(run(filter)).toEqual([]);
  });
});
