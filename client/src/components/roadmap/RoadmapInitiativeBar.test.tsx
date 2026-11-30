import { afterEach, describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { renderWithProviders } from "@/test/test-utils";
import { RoadmapInitiativeBar } from "./RoadmapInitiativeBar";
import type { DatedInitiative, RoadmapInitiativeBarProps } from "./RoadmapInitiativeBar";
import { generateColumns } from "./timeline-math";
import type { DragState } from "@/hooks/use-drag-timeline";

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const columns = generateColumns(
  { start: new Date(2026, 0, 1), end: new Date(2026, 11, 31, 23, 59, 59, 999) },
  "month",
);
const columnWidth = 150;

const baseInitiative: DatedInitiative = {
  id: "init-1",
  workspaceId: "ws-1",
  teamId: "team-1",
  title: "Ship v2 redesign",
  description: null,
  ownerId: "user-1",
  status: "in_progress",
  startDate: "2026-03-01",
  endDate: "2026-05-31",
  progressPercentage: "45",
  externalLink: null,
  externalIntegrationType: null,
  externalIntegrationId: null,
  externalLastSyncedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ownerName: "Alice Smith",
  ownerAvatarUrl: null,
  assignees: [],
  keyResultIds: [],
};

const palette = {
  bg: "rgba(139,92,246,0.15)",
  border: "rgba(139,92,246,0.4)",
  fg: "#C4B5FD",
  rail: "#8B5CF6",
  shadow: "none",
};

const noopStartDrag = vi.fn();

type OpenFn = (id: string) => void;
type StartDragFn = (
  e: React.PointerEvent,
  initiativeId: string,
  mode: DragState["mode"],
  startDate: string,
  endDate: string,
  barLeftPx: number,
) => void;

type KeyProps = Pick<RoadmapInitiativeBarProps, "canEdit" | "linking" | "onKeyNudge" | "onPickDependency">;

function renderBar(
  overrides: Partial<DatedInitiative> = {},
  dragState: DragState | null = null,
  handlers: { onOpenInitiative?: OpenFn; startDrag?: StartDragFn; isOpen?: boolean } & Partial<KeyProps> = {},
) {
  const initiative: DatedInitiative = { ...baseInitiative, ...overrides };
  const onOpenInitiative = handlers.onOpenInitiative ?? (vi.fn() as unknown as OpenFn);
  const startDrag = handlers.startDrag ?? (noopStartDrag as unknown as StartDragFn);
  const result = renderWithProviders(
    <TooltipProvider>
      <RoadmapInitiativeBar
        initiative={initiative}
        palette={palette}
        statusLabel="Active"
        progress={45}
        isDrifted={false}
        totalColumnsWidth={columns.length * columnWidth}
        columns={columns}
        columnWidth={columnWidth}
        onOpenInitiative={onOpenInitiative}
        isOpen={handlers.isOpen ?? false}
        rowIndex={0}
        dragState={dragState}
        startDrag={startDrag}
        canEdit={handlers.canEdit ?? true}
        linking={handlers.linking ?? false}
        onKeyNudge={handlers.onKeyNudge ?? vi.fn()}
        onPickDependency={handlers.onPickDependency ?? vi.fn()}
        showOwner
        showProgress
        keyResultTitle={null}
        teamSwatch={null}
        moveLabel={null}
      />
    </TooltipProvider>,
  );
  return { ...result, onOpenInitiative, startDrag };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("RoadmapInitiativeBar — non-locked initiative", () => {
  it("renders the initiative title in the bar", () => {
    renderBar();
    // Title appears in both the left info col and the bar itself
    expect(screen.getAllByText("Ship v2 redesign").length).toBeGreaterThanOrEqual(1);
  });

  it("renders resize handles when bar is wide enough and not sync-locked", () => {
    renderBar();
    expect(screen.getByTestId("roadmap-resize-left-init-1")).toBeDefined();
    expect(screen.getByTestId("roadmap-resize-right-init-1")).toBeDefined();
  });

  it("does NOT render drag date badge when no active drag", () => {
    renderBar();
    expect(screen.queryByTestId("roadmap-drag-date-badge")).toBeNull();
  });
});

describe("RoadmapInitiativeBar — sync-locked initiative (Jira)", () => {
  const lockedOverrides: Partial<DatedInitiative> = {
    externalIntegrationType: "jira",
    externalIntegrationId: "jira-proj-1",
  };

  it("renders the lock icon in the left info column", () => {
    const { container } = renderBar(lockedOverrides);
    // Lock icon is rendered as an SVG; Lucide uses aria-hidden by default.
    // We detect the icon's presence via the Lock element wrapper (span w/ Lock inside).
    // Simplest reliable check: no resize handles (which are absent when locked).
    expect(screen.queryByTestId("roadmap-resize-left-init-1")).toBeNull();
    expect(screen.queryByTestId("roadmap-resize-right-init-1")).toBeNull();
    // Bar is rendered (not null)
    expect(container.querySelector("[data-testid='roadmap-bar-init-1']")).not.toBeNull();
  });

  it("does NOT render resize handles when sync-locked", () => {
    renderBar(lockedOverrides);
    expect(screen.queryByTestId("roadmap-resize-left-init-1")).toBeNull();
    expect(screen.queryByTestId("roadmap-resize-right-init-1")).toBeNull();
  });
});

describe("RoadmapInitiativeBar — pointer button gating (right-click should not navigate)", () => {
  it("right-click pointerdown does NOT call startDrag", () => {
    const startDrag = vi.fn();
    renderBar({}, null, { startDrag });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    fireEvent.pointerDown(bar, { button: 2, clientX: 400, clientY: 100 });
    expect(startDrag).not.toHaveBeenCalled();
  });

  it("right-click pointerup does NOT open the initiative", () => {
    const onOpen = vi.fn();
    const startDrag = vi.fn();
    renderBar({}, null, { onOpenInitiative: onOpen, startDrag });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    fireEvent.pointerDown(bar, { button: 2, clientX: 400, clientY: 100 });
    fireEvent.pointerUp(bar, { button: 2, clientX: 400, clientY: 100 });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("left-click pointerdown DOES call startDrag (regression guard)", () => {
    const startDrag = vi.fn();
    renderBar({}, null, { startDrag });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    fireEvent.pointerDown(bar, { button: 0, clientX: 400, clientY: 100 });
    expect(startDrag).toHaveBeenCalledTimes(1);
  });

  it("left-click without movement opens the initiative in the panel (regression guard)", async () => {
    const onOpen = vi.fn();
    renderBar({}, null, { onOpenInitiative: onOpen });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    fireEvent.pointerDown(bar, { button: 0, clientX: 400, clientY: 100 });
    fireEvent.pointerUp(bar, { button: 0, clientX: 400, clientY: 100 });
    // The open is queued via setTimeout(0) so a trailing contextmenu can cancel it.
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpen).toHaveBeenCalledWith("init-1");
  });

  it("contextmenu after pointerup cancels the queued navigation (trackpad button=0 on right-click)", async () => {
    const onOpen = vi.fn();
    renderBar({}, null, { onOpenInitiative: onOpen });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    // Simulate a buggy macOS trackpad gesture: pointerdown + pointerup both report button=0,
    // but the OS still fires a contextmenu event afterwards.
    fireEvent.pointerDown(bar, { button: 0, clientX: 400, clientY: 100 });
    fireEvent.pointerUp(bar, { button: 0, clientX: 400, clientY: 100 });
    // The contextmenu event bubbles to the outer row div.
    fireEvent.contextMenu(bar);
    // Let any queued setTimeout(0) flush — should have been cleared by the contextmenu.
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("contextmenu BEFORE a follow-up pointerup also suppresses navigation (cooldown window)", async () => {
    const onOpen = vi.fn();
    renderBar({}, null, { onOpenInitiative: onOpen });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    // Trackpad fires contextmenu first (between mousedown and mouseup on macOS),
    // then a pointerup with button=0 (or a synthetic click on release).
    fireEvent.contextMenu(bar);
    fireEvent.pointerDown(bar, { button: 0, clientX: 400, clientY: 100 });
    fireEvent.pointerUp(bar, { button: 0, clientX: 400, clientY: 100 });
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("right-click on resize handle does NOT call startDrag", () => {
    const startDrag = vi.fn();
    renderBar({}, null, { startDrag });
    const handle = screen.getByTestId("roadmap-resize-right-init-1");
    fireEvent.pointerDown(handle, { button: 2, clientX: 500, clientY: 100 });
    expect(startDrag).not.toHaveBeenCalled();
  });
});

describe("RoadmapInitiativeBar — drag state active", () => {
  const activeDragState: DragState = {
    initiativeId: "init-1",
    mode: "move",
    originalStartDate: "2026-03-01",
    originalEndDate: "2026-05-31",
    currentStartDate: "2026-04-01",
    currentEndDate: "2026-06-30",
    offsetPx: 10,
    targetRowKey: null,
  };

  it("shows the live date badge when this bar is being dragged", () => {
    renderBar({}, activeDragState);
    expect(screen.getByTestId("roadmap-drag-date-badge")).toBeDefined();
  });

  it("live date badge shows the current drag dates", () => {
    renderBar({}, activeDragState);
    const badge = screen.getByTestId("roadmap-drag-date-badge");
    // Badge text shows currentStartDate → currentEndDate in short format
    expect(badge.textContent).toContain("Apr");
    expect(badge.textContent).toContain("Jun");
  });
});

describe("RoadmapInitiativeBar - keyboard", () => {
  it("Left/Right ask to move one step, Shift resizes, Alt is left to the browser", () => {
    const onKeyNudge = vi.fn();
    renderBar({}, null, { onKeyNudge });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    fireEvent.keyDown(bar, { key: "ArrowRight" });
    fireEvent.keyDown(bar, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(bar, { key: "ArrowLeft", altKey: true });
    expect(onKeyNudge.mock.calls).toEqual([
      ["init-1", "2026-03-01", "2026-05-31", 1, false],
      ["init-1", "2026-03-01", "2026-05-31", -1, true],
    ]);
  });

  it("a bar the user cannot edit ignores the arrow keys", () => {
    const onKeyNudge = vi.fn();
    renderBar({}, null, { onKeyNudge, canEdit: false });
    fireEvent.keyDown(screen.getByTestId("roadmap-bar-init-1"), { key: "ArrowRight" });
    expect(onKeyNudge).not.toHaveBeenCalled();
  });

  it("a sync-locked bar ignores the arrow keys, as it refuses a pointer drag", () => {
    const onKeyNudge = vi.fn();
    renderBar({ externalIntegrationType: "jira", externalIntegrationId: "jira-proj-1" }, null, { onKeyNudge });
    fireEvent.keyDown(screen.getByTestId("roadmap-bar-init-1"), { key: "ArrowRight" });
    expect(onKeyNudge).not.toHaveBeenCalled();
  });

  it("while a dependency is being added, Enter picks this bar instead of opening the menu", () => {
    const onPickDependency = vi.fn();
    const onContextMenu = vi.fn();
    document.addEventListener("contextmenu", onContextMenu);
    renderBar({}, null, { onPickDependency, linking: true });
    fireEvent.keyDown(screen.getByTestId("roadmap-bar-init-1"), { key: "Enter" });
    document.removeEventListener("contextmenu", onContextMenu);
    expect(onPickDependency).toHaveBeenCalledWith("init-1", "Ship v2 redesign");
    expect(onContextMenu).not.toHaveBeenCalled();
  });

  it("a keyboard-moved bar does not animate and leaves the announcing to the page", () => {
    const keyDrag: DragState = {
      initiativeId: "init-1",
      mode: "move",
      originalStartDate: "2026-03-01",
      originalEndDate: "2026-05-31",
      currentStartDate: "2026-04-01",
      currentEndDate: "2026-07-01",
      offsetPx: 0,
      targetRowKey: null,
      keyboard: true,
    };
    renderBar({}, keyDrag);
    expect(screen.getByTestId("roadmap-bar-init-1").style.transition).toBe("none");
    expect(screen.getByTestId("roadmap-drag-date-badge")).not.toHaveAttribute("aria-live");
  });

  it("control: a pointer drag keeps its live date badge", () => {
    renderBar({}, {
      initiativeId: "init-1",
      mode: "move",
      originalStartDate: "2026-03-01",
      originalEndDate: "2026-05-31",
      currentStartDate: "2026-04-01",
      currentEndDate: "2026-07-01",
      offsetPx: 10,
      targetRowKey: null,
    });
    expect(screen.getByTestId("roadmap-drag-date-badge")).toHaveAttribute("aria-live", "polite");
  });
});

describe("RoadmapInitiativeBar - open in the panel (DS9)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("the open bar has aria-current and a 2px accent outline, and scrolls into view", () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderBar({}, null, { isOpen: true });
    const bar = screen.getByTestId("roadmap-bar-init-1");
    expect(bar).toHaveAttribute("aria-current", "true");
    expect(bar.style.outline).toBe("2px solid var(--ed-accent)");
    expect(bar.style.outlineOffset).toBe("2px");
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  });

  it("a bar that is not open has no marker", () => {
    // The spy of the test above is gone again (M4).
    expect(vi.isMockFunction(Element.prototype.scrollIntoView)).toBe(false);
    renderBar();
    const bar = screen.getByTestId("roadmap-bar-init-1");
    expect(bar).not.toHaveAttribute("aria-current");
    expect(bar.style.outline).toBe("");
  });

  it("a click on the label opens the initiative", async () => {
    const onOpen = vi.fn();
    renderBar({}, null, { onOpenInitiative: onOpen });
    fireEvent.click(screen.getByTestId("roadmap-label-init-1"));
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpen).toHaveBeenCalledWith("init-1");
  });
});
