import { describe, expect, it } from "vitest";
import { ROADMAP_TEMPLATES, parseRoadmapConfig, roadmapConfigSchema } from "./roadmaps";

const defaults = {
  groupBy: "key_result",
  filters: {},
  card: { owner: true, progress: true },
  colorBy: "status",
  zoom: "month",
  showInactiveLanes: false,
};

describe("shared/roadmaps", () => {
  it("parses an empty config to the defaults", () => {
    expect(parseRoadmapConfig({})).toEqual(defaults);
  });

  it("keeps a good key when a sibling key is bad", () => {
    const c = parseRoadmapConfig({ groupBy: "nonsense", zoom: "year" });
    expect(c.zoom).toBe("year");
    expect(c.groupBy).toBe("key_result");
  });

  it("drops removed card keys", () => {
    expect(parseRoadmapConfig({ card: { keyResult: false, drift: false } }).card).toEqual({
      owner: true,
      progress: true,
    });
  });

  it("never throws on junk", () => {
    expect(parseRoadmapConfig(null)).toEqual(defaults);
    expect(parseRoadmapConfig("x")).toEqual(defaults);
  });

  it("validates filter statuses against the initiative enum", () => {
    expect(roadmapConfigSchema.safeParse({ groupBy: "team", filters: { statuses: ["blocked"] } }).success).toBe(true);
    expect(roadmapConfigSchema.safeParse({ filters: { statuses: ["done"] } }).success).toBe(false);
  });

  it("fails closed on bad filters: never widens", () => {
    const f = (filters?: unknown) => parseRoadmapConfig({ filters }).filters;
    expect(f({ statuses: ["blocked", "done"], teamIds: ["t1"] })).toEqual({ statuses: ["blocked"], teamIds: ["t1"] });
    expect(f({ statuses: ["done"] })).toEqual({ statuses: [] });
    expect(f({ teamIds: 5, ownerIds: ["u1"] })).toEqual({ teamIds: [], ownerIds: ["u1"] });
    expect(f({ planIds: ["p1", "x".repeat(37)] })).toEqual({ planIds: ["p1"] });
    expect(f({})).toEqual({});
    expect(parseRoadmapConfig({}).filters).toEqual({});
  });

  it("maps templates to view types and group-by values", () => {
    expect(ROADMAP_TEMPLATES.map((t) => [t.id, t.viewType, t.groupBy])).toEqual([
      ["timeline_kr", "timeline", "key_result"],
      ["timeline_team", "timeline", "team"],
      ["timeline_owner", "timeline", "owner"],
      ["timeline_plan", "timeline", "plan"],
      ["kanban_status", "kanban", "none"],
      ["now_next_later", "now_next_later", "none"],
    ]);
  });
});
