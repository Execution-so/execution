import { describe, expect, it } from "vitest";
import { parseRoadmapConfig, type RoadmapConfig } from "@shared/roadmaps";
import type { RoadmapSwimLane } from "@/hooks/use-api";
import { buildRoadmapRows, withoutRemovedId, type RoadmapRowsContext } from "./roadmap-rows";

const init = (id: string, o: Record<string, unknown>) => ({ id, title: id, ...o }) as never;
const lane = (kr: string, objectiveId: string, objectiveTitle: string, planId: string, planName: string, initiatives: unknown[]) =>
  ({ keyResult: { id: kr, title: kr }, objectiveId, objectiveTitle, planId, planName, initiatives }) as unknown as RoadmapSwimLane;

const lanes = [
  lane("kr1", "o1", "Grow", "p2", "Zeta plan", [
    init("i1", { status: "in_progress", teamId: "t1", ownerId: "u1", ownerName: "Zed" }),
    init("i2", { status: "not_started", teamId: "t2", ownerId: "u2", ownerName: "Amy" }),
  ]),
  lane("kr2", "o2", "Grow", "p1", "Alpha plan", [
    init("i3", { status: "blocked", teamId: "t1", ownerId: "u3", ownerName: "Amy" }),
  ]),
  lane("kr3", "o3", "Ship", "p1", "Alpha plan", [
    init("i4", { status: "in_progress", teamId: "t2", ownerId: "u4", ownerName: null }),
  ]),
];
const ctx: RoadmapRowsContext = {
  teams: [
    { id: "t1", name: "Web", color: "#111" },
    { id: "t2", name: "API", color: null },
  ],
  memberEmails: new Map([["u2", "amy1@x.io"]]),
};
const none = { teamIds: [], ownerIds: [], planIds: [] };
const cfg = (o: Partial<RoadmapConfig>): RoadmapConfig => ({ ...parseRoadmapConfig({}), ...o });
const ids = (r: { rows: { initiatives: { id: string }[] }[] }) => r.rows.flatMap((x) => x.initiatives.map((i) => i.id));

describe("buildRoadmapRows", () => {
  it("key_result rows keep lane order and carry the lane", () => {
    const r = buildRoadmapRows(lanes, cfg({}), ctx, none);
    expect(r.rows.map((x) => x.key)).toEqual(["kr1", "kr2", "kr3"]);
    expect(r.rows[0].lane).toBe(lanes[0]);
    expect(r.visibleCount).toBe(4);
  });

  it("absent filters show everything; an empty present array shows nothing", () => {
    expect(buildRoadmapRows(lanes, cfg({ filters: {} }), ctx, none).visibleCount).toBe(4);
    const r = buildRoadmapRows(lanes, cfg({ filters: { statuses: [] } }), ctx, none);
    expect(r.rows).toEqual([]);
    expect(r.visibleCount).toBe(0);
  });

  it("ORs inside a filter and ANDs across filters", () => {
    const f = { statuses: ["in_progress", "blocked"] as never, teamIds: ["t1"] };
    expect(ids(buildRoadmapRows(lanes, cfg({ filters: f }), ctx, none))).toEqual(["i1", "i3"]);
    expect(ids(buildRoadmapRows(lanes, cfg({ filters: { ...f, planIds: ["p1"] } }), ctx, none))).toEqual(["i3"]);
    expect(ids(buildRoadmapRows(lanes, cfg({ filters: { ownerIds: ["u1", "u4"] } }), ctx, none))).toEqual(["i1", "i4"]);
  });

  it("a removed id matches nothing, a live id beside it still works", () => {
    const gone = { ...none, teamIds: ["gone"] };
    const r = buildRoadmapRows(lanes, cfg({ filters: { teamIds: ["gone"] } }), ctx, gone);
    expect(r.rows).toEqual([]);
    expect(r.visibleCount).toBe(0);
    expect(ids(buildRoadmapRows(lanes, cfg({ filters: { teamIds: ["gone", "t1"] } }), ctx, gone))).toEqual(["i1", "i3"]);
  });

  it("a live id listed as removed matches nothing", () => {
    const r = buildRoadmapRows(lanes, cfg({ filters: { teamIds: ["t1"] } }), ctx, { ...none, teamIds: ["t1"] });
    expect(r.rows).toEqual([]);
    expect(r.visibleCount).toBe(0);
    expect(ids(buildRoadmapRows(lanes, cfg({ filters: { teamIds: ["t1", "t2"] } }), ctx, { ...none, teamIds: ["t1"] }))).toEqual(["i2", "i4"]);
  });

  it("plan rows sort A to Z", () => {
    const r = buildRoadmapRows(lanes, cfg({ groupBy: "plan" }), ctx, none);
    expect(r.rows.map((x) => x.title)).toEqual(["Alpha plan", "Zeta plan"]);
    expect(r.rows[0].count).toBe(2);
  });

  it("team rows sort by name, carry the swatch, and start from workspace teams", () => {
    const r = buildRoadmapRows(lanes, cfg({ groupBy: "team" }), ctx, none);
    expect(r.rows.map((x) => [x.title, x.swatch])).toEqual([["API", null], ["Web", "#111"]]);
  });

  it("owner rows use ownerName, Unknown owner for null, and qualify duplicates by email", () => {
    const r = buildRoadmapRows(lanes, cfg({ groupBy: "owner" }), ctx, none);
    expect(r.rows.map((x) => [x.title, x.qualifier])).toEqual([
      ["Amy", "amy1@x.io"],
      ["Amy", null],
      ["Unknown owner", null],
      ["Zed", null],
    ]);
  });

  it("an owner who left the workspace still groups and filters", () => {
    const r = buildRoadmapRows(lanes, cfg({ groupBy: "owner", filters: { ownerIds: ["u4"] } }), { ...ctx, memberEmails: new Map() }, none);
    expect(r.rows.map((x) => x.title)).toEqual(["Unknown owner"]);
  });

  it("status rows follow enum order with STATUS_LABELS titles", () => {
    const r = buildRoadmapRows(lanes.slice(0, 2), cfg({ groupBy: "status" }), ctx, none);
    expect(r.rows.map((x) => x.title)).toEqual(["Planned", "Active", "Blocked"]);
  });

  it("none gives one row keyed all, titled All initiatives", () => {
    const r = buildRoadmapRows(lanes, cfg({ groupBy: "none" }), ctx, none);
    expect(r.rows.map((x) => [x.key, x.title, x.count])).toEqual([["all", "All initiatives", 4]]);
  });

  it("objective rows keep lane order and qualify equal titles with the plan name", () => {
    const r = buildRoadmapRows(lanes, cfg({ groupBy: "objective" }), ctx, none);
    expect(r.rows.map((x) => [x.title, x.qualifier])).toEqual([
      ["Grow", "Zeta plan"],
      ["Grow", "Alpha plan"],
      ["Ship", null],
    ]);
  });

  it("drops rows left empty by filters and keeps initiative order", () => {
    const r = buildRoadmapRows(lanes, cfg({ filters: { statuses: ["in_progress"] } }), ctx, none);
    expect(r.rows.map((x) => x.key)).toEqual(["kr1", "kr3"]);
    expect(ids(r)).toEqual(["i1", "i4"]);
  });
});

describe("withoutRemovedId", () => {
  it("drops only that id", () => {
    const c = cfg({ filters: { teamIds: ["a", "b"], ownerIds: ["a"] } });
    const out = withoutRemovedId(c, "teamIds", "a");
    expect(out.filters).toEqual({ teamIds: ["b"], ownerIds: ["a"] });
  });

  // protects=filters fail closed: the last removed id means All, never []
  it.each(["teamIds", "ownerIds", "planIds"] as const)("the last id in %s drops the sub-key", (kind) => {
    const c = cfg({ filters: { statuses: ["blocked"], [kind]: ["gone"] } });
    expect(withoutRemovedId(c, kind, "gone").filters).toEqual({ statuses: ["blocked"] });
  });

  it.each(["teamIds", "ownerIds", "planIds"] as const)("drops only that id from %s", (kind) => {
    const c = cfg({ filters: { [kind]: ["keep", "gone"] } });
    expect(withoutRemovedId(c, kind, "gone").filters).toEqual({ [kind]: ["keep"] });
  });
});
