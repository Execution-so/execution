import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import { parseRoadmapConfig, type RoadmapConfig, type RemovedFilterIds } from "@shared/roadmaps";
import { RoadmapScopeLine } from "./RoadmapScopeLine";

const NONE: RemovedFilterIds = { teamIds: [], ownerIds: [], planIds: [] };
const BASE = parseRoadmapConfig({});
const TEAMS = [
  { id: "t-1", name: "Growth", color: "rgb(1, 2, 3)" },
  { id: "t-2", name: "Platform", color: "rgb(4, 5, 6)" },
];

function renderLine(p: Partial<Parameters<typeof RoadmapScopeLine>[0]> = {}) {
  const props = {
    teamName: null,
    config: BASE,
    removed: NONE,
    visibleCount: 18,
    hiddenInactiveCount: 0,
    onRemoveId: vi.fn(),
    colorBy: "status" as const,
    teams: TEAMS,
    ...p,
  };
  render(<RoadmapScopeLine {...props} />);
  return props;
}

const line = () => screen.getByTestId("roadmap-scope-line");

describe("RoadmapScopeLine", () => {
  it("is a caption with the count alone when nothing narrows the roadmap", () => {
    renderLine();
    expect(line()).toHaveClass("caption");
    expect(line()).toHaveTextContent(/^18 initiatives$/);
  });

  it("names the team, each active filter, the count and the hidden inactive rows", () => {
    const config: RoadmapConfig = {
      ...BASE,
      filters: { statuses: ["in_progress", "blocked", "completed"], teamIds: ["t-1"], ownerIds: ["u-1", "u-2"], planIds: ["p-1"] },
    };
    renderLine({ teamName: "Growth", config, hiddenInactiveCount: 4 });
    const text = line().textContent ?? "";
    for (const part of ["Team: Growth", "Status: 3 of 5", "Teams: 1", "Owners: 2", "Plans: 1", "18 initiatives", "4 inactive rows hidden"]) {
      expect(text).toContain(part);
    }
  });

  it("leaves out the team and the inactive count when there is none", () => {
    renderLine({ config: { ...BASE, filters: { statuses: [] } } });
    expect(line()).not.toHaveTextContent("Team:");
    expect(line()).not.toHaveTextContent("inactive");
    expect(line()).toHaveTextContent("Status: 0 of 5");
  });

  it("shows each removed id as a grey chip whose X takes it out of the filters", () => {
    const config: RoadmapConfig = { ...BASE, filters: { teamIds: ["t-1", "t-gone"], ownerIds: ["u-gone"], planIds: ["p-gone"] } };
    const removed: RemovedFilterIds = { teamIds: ["t-gone"], ownerIds: ["u-gone"], planIds: ["p-gone"] };
    const props = renderLine({ config, removed });

    const chips = screen.getAllByTestId("roadmap-removed-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["Removed team", "Removed person", "Removed plan"]);
    expect(chips[0]).toHaveClass("chip");

    const x = within(chips[0]).getByRole("button", { name: "Take removed team out of the filters" });
    expect(x).toHaveClass("min-h-11", "min-w-11");
    fireEvent.click(x);
    expect(props.onRemoveId).toHaveBeenCalledWith("teamIds", "t-gone");
  });

  it("a chip has no X for a viewer, and an id already out of the config shows no chip", () => {
    const config: RoadmapConfig = { ...BASE, filters: { teamIds: ["t-gone"] } };
    renderLine({ config, removed: { teamIds: ["t-gone"], ownerIds: ["u-gone"], planIds: [] }, onRemoveId: undefined });
    const chips = screen.getAllByTestId("roadmap-removed-chip");
    expect(chips).toHaveLength(1);
    expect(within(chips[0]).queryByRole("button")).toBeNull();
  });

  it("the legend lists the five statuses with their swatches in status mode", () => {
    renderLine();
    const legend = screen.getByRole("list", { name: "Colour key" });
    const items = within(legend).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["Planned", "Active", "Blocked", "Completed", "Cancelled"]);
    for (const i of items) expect(i.querySelector("[data-swatch]")).not.toBeNull();
  });

  it("the legend lists the teams in view with their colours in team mode", () => {
    renderLine({ colorBy: "team" });
    const items = within(screen.getByRole("list", { name: "Colour key" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["Growth", "Platform"]);
    expect((items[0].querySelector("[data-swatch]") as HTMLElement).style.background).toBe("rgb(1, 2, 3)");
  });

  it("names hidden finished work, and Show them is a small line button for an editor", () => {
    const onShowFinished = vi.fn();
    renderLine({ hiddenFinishedCount: 2, onShowFinished });
    expect(line()).toHaveTextContent("18 initiatives · 2 completed or cancelled hidden.");
    const show = screen.getByRole("button", { name: "Show them" });
    expect(show).toHaveClass("btn", "btn-line", "btn-sm");
    fireEvent.click(show);
    expect(onShowFinished).toHaveBeenCalled();
  });

  it("no hidden finished work, no line and no Show them", () => {
    renderLine({ onShowFinished: vi.fn() });
    expect(line()).not.toHaveTextContent("hidden");
    expect(screen.queryByRole("button", { name: "Show them" })).toBeNull();
  });

  it("a board draws no status legend but keeps the team legend", () => {
    const { unmount } = render(<RoadmapScopeLine teamName={null} config={BASE} removed={NONE} visibleCount={1} hiddenInactiveCount={0} colorBy="status" teams={TEAMS} showStatusLegend={false} />);
    expect(screen.queryByRole("list", { name: "Colour key" })).toBeNull();
    unmount();
    renderLine({ colorBy: "team", showStatusLegend: false });
    expect(within(screen.getByRole("list", { name: "Colour key" })).getAllByRole("listitem")).toHaveLength(2);
  });
});
