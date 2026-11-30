import { describe, expect, it } from "vitest";
import { buildRoadmapRows } from "./roadmap-rows";
import type { RoadmapConfig } from "./roadmaps";

const labels = { all: "All", unknownOwner: "Unknown owner", unnamedTeam: "Unnamed team", status: {} };

describe("buildRoadmapRows", () => {
  it("a team the context does not know is titled with labels.unnamedTeam, never its id", () => {
    const lane = {
      keyResult: { id: "kr", title: "KR" },
      objectiveId: "o",
      objectiveTitle: "O",
      planId: "p",
      planName: "P",
      initiatives: [{ status: "in_progress", teamId: "t-gone", ownerId: "u" }],
    };
    const config = { groupBy: "team", filters: {} } as unknown as RoadmapConfig;
    const { rows } = buildRoadmapRows([lane], config, { teams: [], memberEmails: new Map(), labels }, {
      teamIds: [],
      ownerIds: [],
      planIds: [],
    });
    expect(rows[0].title).toBe("Unnamed team");
    expect(rows[0].title).not.toBe("t-gone");
  });
});
