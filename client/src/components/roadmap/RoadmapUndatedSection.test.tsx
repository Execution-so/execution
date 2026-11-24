import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { renderWithProviders } from "@/test/test-utils";
import { RoadmapUndatedSection } from "./RoadmapUndatedSection";
import type { Initiative } from "@/hooks/use-api";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeInit(overrides: Partial<Initiative> = {}): Initiative {
  return {
    id: "init-u1",
    workspaceId: "ws-1",
    teamId: "team-1",
    title: "Undated initiative",
    description: null,
    ownerId: "user-1",
    status: "not_started",
    startDate: null,
    endDate: null,
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ownerName: "Alice",
    ownerAvatarUrl: null,
    assignees: [],
    keyResultIds: ["kr-1"],
    ...overrides,
  };
}

const defaultProps = {
  visibleKrIds: new Set(["kr-1"]),
  canEdit: true,
  onSchedule: vi.fn(),
  isScheduling: false,
  onScheduleDragStart: vi.fn(),
  setLocation: vi.fn(),
};

function render(initiatives: Initiative[], propOverrides: Partial<typeof defaultProps> = {}) {
  const props = { ...defaultProps, ...propOverrides };
  return renderWithProviders(
    <TooltipProvider>
      <RoadmapUndatedSection
        undatedInitiatives={initiatives}
        setLocation={props.setLocation}
        visibleKrIds={props.visibleKrIds}
        canEdit={props.canEdit}
        onSchedule={props.onSchedule}
        isScheduling={props.isScheduling}
        onScheduleDragStart={props.onScheduleDragStart}
      />
    </TooltipProvider>,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RoadmapUndatedSection", () => {
  it("renders the Schedule button for each undated initiative", () => {
    render([makeInit({ id: "init-u1" }), makeInit({ id: "init-u2", title: "Second init" })]);
    const buttons = screen.getAllByTestId("schedule-button");
    expect(buttons).toHaveLength(2);
  });

  it("renders the section header with correct count", () => {
    render([makeInit()]);
    expect(screen.getByText("No Dates Assigned (1)")).toBeDefined();
  });

  it("Schedule button opens the popover when clicked", async () => {
    render([makeInit()]);
    const btn = screen.getByTestId("schedule-button");
    fireEvent.click(btn);
    // Popover renders "Set date range" label when open
    expect(await screen.findByText("Set date range")).toBeDefined();
  });

  it("Schedule button is disabled for sync-locked initiative (Linear)", () => {
    const init = makeInit({
      externalIntegrationType: "linear",
      externalIntegrationId: "linear-proj-1",
    });
    render([init]);
    const btn = screen.getByTestId("schedule-button");
    expect(btn).toBeDisabled();
  });

  it("Schedule button is disabled for sync-locked initiative (Jira)", () => {
    const init = makeInit({
      externalIntegrationType: "jira",
      externalIntegrationId: "jira-1",
    });
    render([init]);
    const btn = screen.getByTestId("schedule-button");
    expect(btn).toBeDisabled();
  });

  it("Schedule button is disabled when canEdit is false", () => {
    render([makeInit()], { canEdit: false });
    const btn = screen.getByTestId("schedule-button");
    expect(btn).toBeDisabled();
  });

  it("grip handle calls onScheduleDragStart with (initiativeId, primaryKrId, clientX) when KR is visible", () => {
    const onScheduleDragStart = vi.fn();
    render([makeInit({ id: "init-u1", keyResultIds: ["kr-1"] })], {
      visibleKrIds: new Set(["kr-1"]),
      onScheduleDragStart,
    });
    const grip = screen.getByTestId("schedule-drag-grip");
    fireEvent.pointerDown(grip, { clientX: 250 });
    expect(onScheduleDragStart).toHaveBeenCalledWith("init-u1", "kr-1", 250);
  });

  it("grip handle is disabled when KR is filtered out (no keyResultIds overlap with visibleKrIds)", () => {
    const onScheduleDragStart = vi.fn();
    render([makeInit({ keyResultIds: ["kr-99"] })], {
      visibleKrIds: new Set(["kr-1"]), // kr-99 is NOT in the visible set
      onScheduleDragStart,
    });
    const grip = screen.getByTestId("schedule-drag-grip");
    expect(grip.getAttribute("data-disabled")).toBe("true");
    fireEvent.pointerDown(grip, { clientX: 100 });
    expect(onScheduleDragStart).not.toHaveBeenCalled();
  });

  it("grip handle is disabled when keyResultIds is empty", () => {
    const onScheduleDragStart = vi.fn();
    render([makeInit({ keyResultIds: [] })], {
      visibleKrIds: new Set(["kr-1"]),
      onScheduleDragStart,
    });
    const grip = screen.getByTestId("schedule-drag-grip");
    expect(grip.getAttribute("data-disabled")).toBe("true");
    fireEvent.pointerDown(grip, { clientX: 100 });
    expect(onScheduleDragStart).not.toHaveBeenCalled();
  });

  it("renders nothing when undatedInitiatives is empty", () => {
    const { container } = render([]);
    // Entire section returns null
    expect(container.firstChild).toBeNull();
  });

  it("initiative title is rendered in the row", () => {
    render([makeInit({ title: "Plan the migration" })]);
    expect(screen.getByText("Plan the migration")).toBeDefined();
  });
});

// H18 (docs/code-review-2026-07-07.md): the grip started a schedule drag on
// any mouse button, so a right-click press+release committed a bogus date.
describe("RoadmapUndatedSection grip button gate (H18)", () => {
  it("ignores a right-click on the grip", () => {
    const onScheduleDragStart = vi.fn();
    render([makeInit({ id: "i-1" })], { onScheduleDragStart });
    fireEvent.pointerDown(screen.getByTestId("schedule-drag-grip"), { button: 2, clientX: 10 });
    expect(onScheduleDragStart).not.toHaveBeenCalled();
  });

  it("starts the drag on a left-click", () => {
    const onScheduleDragStart = vi.fn();
    render([makeInit({ id: "i-1" })], { onScheduleDragStart });
    fireEvent.pointerDown(screen.getByTestId("schedule-drag-grip"), { button: 0, clientX: 10 });
    expect(onScheduleDragStart).toHaveBeenCalledWith("i-1", "kr-1", 10);
  });
});
