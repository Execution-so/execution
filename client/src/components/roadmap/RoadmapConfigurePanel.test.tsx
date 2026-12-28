/**
 * Configure panel (Task 7). no_claim: a pure component; the save path (one
 * PATCH, debounce, R9) is pinned in use-roadmap-autosave.test.ts and the page
 * wiring in Roadmap.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, renderWithProviders, screen, within } from "@/test/test-utils";
import { parseRoadmapConfig, type RemovedFilterIds, type RoadmapConfig } from "@shared/roadmaps";
import type { Initiative, RoadmapSwimLane } from "@/hooks/use-api";
import type { AutosaveStatus } from "./use-roadmap-autosave";
import { setViewportWidth } from "@/test/viewport";
import { RoadmapConfigurePanel } from "./RoadmapConfigurePanel";

const BASE = parseRoadmapConfig({});
const NO_REMOVED: RemovedFilterIds = { teamIds: [], ownerIds: [], planIds: [] };
const TEAMS = [
  { id: "t-1", name: "Growth" },
  { id: "t-2", name: "Platform" },
];
const MEMBERS = [{ userId: "u-1", fullName: "Alice Smith", email: "alice@example.com" }];
const PLANS = [{ id: "p-1", name: "Q3 plan" }];

type Props = Partial<Parameters<typeof RoadmapConfigurePanel>[0]>;

function setup(props: Props = {}) {
  const onChange = vi.fn();
  const onClose = vi.fn();
  const onRetry = vi.fn();
  const all = {
    open: true,
    onClose,
    config: BASE,
    onChange,
    status: "idle" as AutosaveStatus,
    onRetry,
    canEdit: true,
    teams: TEAMS,
    members: MEMBERS,
    plans: PLANS,
    lanes: [] as RoadmapSwimLane[],
    undated: [] as Initiative[],
    removed: NO_REMOVED,
    viewType: "timeline" as const,
    ...props,
  };
  const view = renderWithProviders(<RoadmapConfigurePanel {...all} />);
  const rerender = (p: Props) => view.rerender(<RoadmapConfigurePanel {...all} {...p} />);
  return { onChange, onClose, onRetry, rerender };
}

const sent = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls.at(-1)?.[0] as RoadmapConfig;

beforeEach(() => setViewportWidth(1440));
afterEach(() => setViewportWidth(1024));

describe("RoadmapConfigurePanel", () => {
  // fails_when=a board offers controls it ignores, or the panel rewrites them
  it("a board roadmap hides group by, zoom and inactive rows", () => {
    const { onChange } = setup({ viewType: "kanban", config: { ...BASE, groupBy: "team", zoom: "year" } });
    const panel = screen.getByRole("complementary", { name: "Configure" });
    const heads = Array.from(panel.querySelectorAll(".rulehead h3")).map((h) => h.textContent);
    expect(heads).toEqual(["FILTERS", "CARD SHOWS", "COLOUR BY"]);
    expect(screen.queryByLabelText("GROUP ROWS BY")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Show rows with no activity in 30 days" })).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "COLOUR BY" })).getByRole("button", { name: "Team" }));
    expect(sent(onChange)).toEqual({ ...BASE, groupBy: "team", zoom: "year", colorBy: "team" });
  });

  // fails_when=the status filter says All while the board hides finished work
  it("on a board the status filter shows what the board shows", () => {
    const { onChange } = setup({ viewType: "now_next_later" });
    const trigger = screen.getByRole("button", { name: "Status 3 of 5" });
    fireEvent.click(trigger);
    expect(screen.getByRole("checkbox", { name: "Planned" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Completed" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Cancelled" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Completed" }));
    expect(sent(onChange).filters).toEqual({ statuses: ["not_started", "in_progress", "blocked", "completed"] });
  });

  it("on a kanban board an absent status filter reads 4 of 5", () => {
    setup({ viewType: "kanban" });
    expect(screen.getByRole("button", { name: "Status 4 of 5" })).toBeInTheDocument();
  });

  // protects=section order and a visible label for every field
  it("sections render in order, each a .rulehead heading, with a visible label per field", () => {
    setup();
    const panel = screen.getByRole("complementary", { name: "Configure" });
    expect(within(panel).getByText("Preview changes here. Save to update the roadmap for everyone.")).toBeInTheDocument();
    // Section headings sit under the shell's h2, as in the initiative panel (8b item 7).
    expect(panel.querySelectorAll(".rulehead h2")).toHaveLength(0);
    const heads = Array.from(panel.querySelectorAll(".rulehead h3")).map((h) => h.textContent);
    expect(heads).toEqual(["GROUP ROWS BY", "FILTERS", "CARD SHOWS", "COLOUR BY", "DEFAULT ZOOM", "INACTIVE ROWS"]);

    const select = within(panel).getByLabelText("GROUP ROWS BY") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Key Result", "Objective", "Plan", "Team", "Owner", "Status", "No grouping",
    ]);
    for (const name of ["Status All", "Teams All", "Owners All", "Plans All"]) {
      const trigger = within(panel).getByRole("button", { name });
      const label = document.getElementById(trigger.getAttribute("aria-labelledby")!.split(" ")[0])!;
      expect(label).toHaveClass("label");
      expect(label.tagName).toBe("LABEL");
    }
    expect(within(panel).getByRole("switch", { name: "Owner avatars" })).toBeChecked();
    expect(within(panel).getByRole("switch", { name: "Progress" })).toBeChecked();
    expect(within(panel).getByRole("switch", { name: "Show rows with no activity in 30 days" })).not.toBeChecked();
  });

  it("zoom and colour by are .seg groups of real buttons with aria-pressed, and each click sends a whole config", () => {
    const { onChange } = setup();
    const zoom = screen.getByRole("group", { name: "DEFAULT ZOOM" });
    const colour = screen.getByRole("group", { name: "COLOUR BY" });
    for (const seg of [zoom, colour]) {
      expect(seg).toHaveClass("seg");
      for (const b of within(seg).getAllByRole("button")) expect(b.tagName).toBe("BUTTON");
    }
    expect(within(zoom).getByRole("button", { name: "Month" })).toHaveAttribute("aria-pressed", "true");
    expect(within(colour).getByRole("button", { name: "Status" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(within(zoom).getByRole("button", { name: "Year" }));
    expect(sent(onChange)).toEqual({ ...BASE, zoom: "year" });
    fireEvent.click(within(colour).getByRole("button", { name: "Team" }));
    expect(sent(onChange)).toEqual({ ...BASE, colorBy: "team" });
    fireEvent.change(screen.getByLabelText("GROUP ROWS BY"), { target: { value: "none" } });
    expect(sent(onChange)).toEqual({ ...BASE, groupBy: "none" });
    fireEvent.click(screen.getByRole("switch", { name: "Progress" }));
    expect(sent(onChange)).toEqual({ ...BASE, card: { owner: true, progress: false } });
    fireEvent.click(screen.getByRole("switch", { name: "Show rows with no activity in 30 days" }));
    expect(sent(onChange)).toEqual({ ...BASE, showInactiveLanes: true });
  });

  // protects=filters fail closed: the UI never writes [], the last box back to All says All
  it("a filter from All writes the rest, and unchecking the last box removes the sub-key and says All", () => {
    const { onChange, rerender } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Teams All" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Growth" }));
    expect(sent(onChange).filters).toEqual({ teamIds: ["t-2"] });

    rerender({ config: { ...BASE, filters: { teamIds: ["t-2"] } } });
    expect(screen.getByRole("button", { name: "Teams 1 of 2" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Growth" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Platform" }));
    expect(sent(onChange).filters).toEqual({});
    expect(onChange.mock.calls.some(([c]) => Object.values((c as RoadmapConfig).filters).some((v) => Array.isArray(v) && v.length === 0))).toBe(false);

    rerender({ config: { ...BASE, filters: {} } });
    expect(screen.getByRole("button", { name: "Teams All" })).toBeInTheDocument();
  });

  // protects=Important 1: "All minus one" never drops a plan the editor cannot see or an owner who left
  it("plan and owner options add what the roadmap shows, so unchecking one from All keeps the rest", () => {
    const lanes = [
      { planId: "p-1", planName: "Q3 plan", initiatives: [{ ownerId: "u-1", ownerName: "Alice Smith" }] },
      { planId: "p-hidden", planName: "Hidden plan", initiatives: [{ ownerId: "u-gone", ownerName: "Gone Person" }] },
    ] as unknown as RoadmapSwimLane[];
    const undated = [{ ownerId: "u-undated", ownerName: null }] as unknown as Initiative[];
    const { onChange } = setup({ lanes, undated });

    fireEvent.click(screen.getByRole("button", { name: "Owners All" }));
    expect(screen.getByRole("checkbox", { name: "Gone Person" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Alice Smith" }));
    expect(sent(onChange).filters).toEqual({ ownerIds: ["u-gone", "u-undated"] });

    fireEvent.click(screen.getByRole("button", { name: "Plans All" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Q3 plan" }));
    expect(sent(onChange).filters).toEqual({ planIds: ["p-hidden"] });
  });

  it("status and plan filters list their options; checking one adds it", () => {
    const { onChange } = setup({ config: { ...BASE, filters: { statuses: ["blocked"] } } });
    expect(screen.getByRole("button", { name: "Status 1 of 5" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Status 1 of 5" }));
    expect(screen.getAllByRole("checkbox").map((c) => document.querySelector(`label[for="${c.id}"]`)?.textContent)).toEqual([
      "Planned", "Active", "Blocked", "Completed", "Cancelled",
    ]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Active" }));
    expect(sent(onChange).filters).toEqual({ statuses: ["blocked", "in_progress"] });
  });

  it("removed ids show as chips; an editor's X takes the id out", () => {
    const { onChange } = setup({
      config: { ...BASE, filters: { teamIds: ["t-1", "t-gone"], planIds: ["p-gone"] } },
      removed: { teamIds: ["t-gone"], ownerIds: [], planIds: ["p-gone"] },
    });
    const chips = screen.getAllByTestId("configure-removed-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["Removed team", "Removed plan"]);
    expect(screen.getByRole("button", { name: "Teams 1 of 2" })).toBeInTheDocument();
    fireEvent.click(within(chips[0]).getByRole("button", { name: "Take removed team out of the filters" }));
    expect(sent(onChange).filters).toEqual({ teamIds: ["t-1"], planIds: ["p-gone"] });
  });

  // protects=Review Focus 5: a viewer can read the settings but change none
  it("a viewer sees every control disabled and the viewer line, and can still open the filter lists", () => {
    setup({
      canEdit: false,
      config: { ...BASE, filters: { teamIds: ["t-gone"] } },
      removed: { teamIds: ["t-gone"], ownerIds: [], planIds: [] },
    });
    const panel = screen.getByRole("complementary", { name: "Configure" });
    expect(within(panel).getByText("Only editors can change this roadmap.")).toBeInTheDocument();
    const controls = panel.querySelectorAll("select, input, [role=switch], .seg button");
    expect(controls.length).toBeGreaterThanOrEqual(9);
    for (const c of Array.from(controls)) expect(c).toBeDisabled();
    expect(within(panel).queryByRole("button", { name: /Take removed/ })).toBeNull();
    // The lists open so a viewer can see what is ticked; the boxes stay locked.
    const triggers = panel.querySelectorAll("[aria-haspopup]");
    expect(triggers).toHaveLength(4);
    for (const t of Array.from(triggers)) expect(t).toBeEnabled();
    fireEvent.click(triggers[1]);
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) expect(b).toBeDisabled();
  });

  it("the live region announces Saved once after a save; Not saved offers Try again", () => {
    const { rerender, onRetry } = setup({ status: "saving" });
    const live = () => document.querySelectorAll('[aria-live="polite"]');
    expect(live()).toHaveLength(1);
    expect(live()[0].textContent).toBe("");
    expect(screen.getByText("Saving")).toBeInTheDocument();

    rerender({ status: "saved" });
    expect(live()[0].textContent).toBe("Saved");
    rerender({ status: "saved" });
    expect(screen.getAllByText("Saved")).toHaveLength(1);

    rerender({ status: "error" });
    expect(live()[0]).toHaveTextContent("Not saved");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("RoadmapConfigurePanel layout", () => {
  it("closed, it renders nothing", () => {
    setup({ open: false });
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("at 1200px it is an aside with aria-labelledby and no scrim, focus moves to its heading, Esc closes a popover first, then the panel", () => {
    setViewportWidth(1200);
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>open</button>
          <RoadmapConfigurePanel
            open={open}
            onClose={onClose}
            config={BASE}
            onChange={() => {}}
            status="idle"
            onRetry={() => {}}
            canEdit
            viewType="timeline"
            teams={TEAMS}
            members={MEMBERS}
            plans={PLANS}
            lanes={[]}
            undated={[]}
            removed={NO_REMOVED}
          />
        </>
      );
    }
    const onClose = vi.fn();
    renderWithProviders(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "open" }));

    const aside = screen.getByRole("complementary", { name: "Configure" });
    expect(aside.tagName).toBe("ASIDE");
    const heading = document.getElementById(aside.getAttribute("aria-labelledby")!)!;
    expect(heading).toHaveTextContent("Configure");
    expect(heading).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".scrim, [data-radix-dialog-overlay]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Teams All" }));
    const growth = screen.getByRole("checkbox", { name: "Growth" });
    fireEvent.keyDown(growth, { key: "Escape" });
    expect(screen.queryByRole("checkbox", { name: "Growth" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(heading, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("at 1199px it renders inside the sheet with one Close button, and the help text is 16px ink-2, not .caption", () => {
    setViewportWidth(1199);
    const { onClose } = setup();
    const sheet = screen.getByRole("dialog", { name: "Configure" });
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(within(sheet).getByText("GROUP ROWS BY")).toBeInTheDocument();
    const intro = within(sheet).getByText("Preview changes here. Save to update the roadmap for everyone.");
    expect(intro).not.toHaveClass("caption");
    expect(intro).toHaveClass("text-(--ink-2)");
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
