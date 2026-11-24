import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { RoadmapDependencyLayer } from "./RoadmapDependencyLayer";
import type { InitiativePosition, InitiativeDates } from "./RoadmapDependencyLayer";
import type { InitiativeDependency } from "@/hooks/use-initiative-dependencies";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WS_ID = "ws1";

const DEP: InitiativeDependency = {
  id: "dep-1",
  workspaceId: WS_ID,
  fromInitiativeId: "init-a",
  toInitiativeId: "init-b",
  createdAt: "2026-01-01T00:00:00.000Z",
};

// FS violation: init-b starts before init-a ends
const DEP_VIOLATED: InitiativeDependency = {
  id: "dep-v",
  workspaceId: WS_ID,
  fromInitiativeId: "init-v-from",
  toInitiativeId: "init-v-to",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const positions = new Map<string, InitiativePosition>([
  ["init-a", { leftPx: 100, widthPx: 80, topPx: 60 }],
  ["init-b", { leftPx: 300, widthPx: 80, topPx: 120 }],
]);

const dates = new Map<string, InitiativeDates>([
  ["init-a", { startDate: "2026-01-01", endDate: "2026-03-31" }],
  ["init-b", { startDate: "2026-04-01", endDate: "2026-06-30" }],
]);

const violatedPositions = new Map<string, InitiativePosition>([
  ["init-v-from", { leftPx: 100, widthPx: 80, topPx: 60 }],
  ["init-v-to", { leftPx: 140, widthPx: 80, topPx: 120 }],
]);

const violatedDates = new Map<string, InitiativeDates>([
  // init-v-to starts 2026-01-15 which is BEFORE init-v-from ends 2026-03-31
  ["init-v-from", { startDate: "2026-01-01", endDate: "2026-03-31" }],
  ["init-v-to", { startDate: "2026-01-15", endDate: "2026-06-30" }],
]);

const krMap = new Map<string, string>([
  ["init-a", "kr-1"],
  ["init-b", "kr-2"],
  ["init-v-from", "kr-3"],
  ["init-v-to", "kr-4"],
]);

const defaultProps = {
  workspaceId: WS_ID,
  height: 600,
  width: 1000,
  initiativePositions: positions,
  initiativeDates: dates,
  initiativeKrMap: krMap,
  collapsedLanes: new Set<string>(),
  hoveredInitiativeId: null,
  focusedInitiativeId: null,
  onDeleteDep: vi.fn(),
};

function mockDeps(deps: InitiativeDependency[]) {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/initiative-dependencies`, () =>
      HttpResponse.json({ success: true, data: deps }),
    ),
  );
}

function mockPrefs(prefs: Record<string, unknown> = {}) {
  server.use(
    http.get("/api/users/me/preferences", () => HttpResponse.json({ success: true, data: prefs })),
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("RoadmapDependencyLayer", () => {
  it("renders an SVG arrow path for an existing dependency", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: true });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer {...defaultProps} />,
    );

    // Wait for dep query to resolve — SVG paths become visible.
    const svg = await screen.findByTestId("roadmap-dep-layer");
    expect(svg).toBeInTheDocument();

    // A <path> element with aria-label should be in the SVG (waits for both queries).
    await waitFor(() => {
      const paths = container.querySelectorAll("path[aria-label]");
      expect(paths.length).toBeGreaterThan(0);
    });
  });

  it("without hover/focus, dep arrows are not rendered (opacity-like hidden)", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: false });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        hoveredInitiativeId={null}
        focusedInitiativeId={null}
      />,
    );

    // Let both queries settle before checking absence.
    await screen.findByTestId("roadmap-dep-layer");
    // Give React Query time to settle — then assert no arrows.
    await waitFor(() => {
      // The deps query resolves: with no hover and showAll=false, no arrows rendered.
      // We check the SVG rendered (proves queries settled) but no aria-labeled paths.
      expect(container.querySelectorAll("path[aria-label]").length).toBe(0);
    });
  });

  it("with hover on a dep initiative, the arrow is rendered", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: false });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        hoveredInitiativeId="init-a"
        focusedInitiativeId={null}
      />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    await waitFor(() => {
      const arrowPaths = container.querySelectorAll("path[aria-label]");
      expect(arrowPaths.length).toBeGreaterThan(0);
    });
  });

  it("'Show all' mode renders all dep arrows regardless of hover", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: true });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        hoveredInitiativeId={null}
        focusedInitiativeId={null}
      />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    await waitFor(() => {
      const arrowPaths = container.querySelectorAll("path[aria-label]");
      expect(arrowPaths.length).toBeGreaterThan(0);
    });
  });

  it("hides dep arrow when the from-initiative's lane is collapsed", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: false });

    // Collapse kr-1 which contains init-a (the FROM side).
    const { container } = renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        collapsedLanes={new Set(["kr-1"])}
        hoveredInitiativeId="init-a"
      />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    // Collapsed lane → no arrows even with hover.
    await waitFor(() => {
      const arrowPaths = container.querySelectorAll("path[aria-label]");
      expect(arrowPaths.length).toBe(0);
    });
  });

  it("FS-violation dep renders with violated aria-label", async () => {
    mockDeps([DEP_VIOLATED]);
    mockPrefs({ showAllRoadmapDependencies: true });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        initiativePositions={violatedPositions}
        initiativeDates={violatedDates}
        initiativeKrMap={new Map([
          ["init-v-from", "kr-3"],
          ["init-v-to", "kr-4"],
        ])}
      />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    await waitFor(() => {
      const arrowPaths = container.querySelectorAll("path[aria-label]");
      const violatedPath = Array.from(arrowPaths).find(
        (p) => p.getAttribute("aria-label")?.includes("Violated"),
      );
      expect(violatedPath).toBeDefined();
    });
  });

  it("hovering an arrow renders the × delete button", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: true });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer {...defaultProps} />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    // Wait for dep arrows to render first.
    await waitFor(() => {
      const hitPaths = container.querySelectorAll("path[stroke='transparent']");
      expect(hitPaths.length).toBeGreaterThan(0);
    });

    // Hover the transparent hit-target path to reveal the × button.
    const hitPaths = container.querySelectorAll("path[stroke='transparent']");
    fireEvent.pointerEnter(hitPaths[0]);

    // After hover, a circle (the × button background) should appear.
    await waitFor(() => {
      const deleteCircle = container.querySelector("circle");
      expect(deleteCircle).not.toBeNull();
    });
  });

  it("clicking the × delete button calls onDeleteDep", async () => {
    mockDeps([DEP]);
    mockPrefs({ showAllRoadmapDependencies: true });

    const onDeleteDep = vi.fn();
    const { container } = renderWithProviders(
      <RoadmapDependencyLayer {...defaultProps} onDeleteDep={onDeleteDep} />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    // Wait for dep arrows to appear.
    await waitFor(() => {
      expect(container.querySelectorAll("path[stroke='transparent']").length).toBeGreaterThan(0);
    });

    // Trigger hover to reveal delete button.
    const hitPaths = container.querySelectorAll("path[stroke='transparent']");
    fireEvent.pointerEnter(hitPaths[0]);

    // Wait for the delete button group to appear (state update after hover).
    await waitFor(() => {
      const deleteGroup = container.querySelector("g[aria-label='Delete dependency']");
      expect(deleteGroup).not.toBeNull();
    });

    const deleteGroup = container.querySelector("g[aria-label='Delete dependency']");
    fireEvent.click(deleteGroup!);

    expect(onDeleteDep).toHaveBeenCalledTimes(1);
    expect(onDeleteDep).toHaveBeenCalledWith(expect.objectContaining({ id: "dep-1" }));
  });

  it("renders banner when violation count >= 6", async () => {
    // Create 6 violated deps with positions and dates.
    const manyViolatedDeps: InitiativeDependency[] = Array.from(
      { length: 6 },
      (_, i) => ({
        id: `dep-mv-${i}`,
        workspaceId: WS_ID,
        fromInitiativeId: `mv-from-${i}`,
        toInitiativeId: `mv-to-${i}`,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const manyPositions = new Map<string, InitiativePosition>();
    const manyDates = new Map<string, InitiativeDates>();
    const manyKrMap = new Map<string, string>();

    for (let i = 0; i < 6; i++) {
      manyPositions.set(`mv-from-${i}`, { leftPx: 100, widthPx: 80, topPx: i * 60 });
      manyPositions.set(`mv-to-${i}`, { leftPx: 140, widthPx: 80, topPx: i * 60 + 120 });
      // Violated: to starts before from ends.
      manyDates.set(`mv-from-${i}`, { startDate: "2026-01-01", endDate: "2026-03-31" });
      manyDates.set(`mv-to-${i}`, { startDate: "2026-01-15", endDate: "2026-06-30" });
      manyKrMap.set(`mv-from-${i}`, `kr-mv-from-${i}`);
      manyKrMap.set(`mv-to-${i}`, `kr-mv-to-${i}`);
    }

    mockDeps(manyViolatedDeps);
    mockPrefs({ showAllRoadmapDependencies: true });

    renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        initiativePositions={manyPositions}
        initiativeDates={manyDates}
        initiativeKrMap={manyKrMap}
      />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    // Banner mode: should show violation count text.
    expect(
      await screen.findByText(/dependency violations/i),
    ).toBeInTheDocument();
  });

  it("with 7 violations and 3 healthy deps, all 10 arrows render alongside the banner", async () => {
    const violatedDeps: InitiativeDependency[] = Array.from(
      { length: 7 },
      (_, i) => ({
        id: `dep-v-${i}`,
        workspaceId: WS_ID,
        fromInitiativeId: `v-from-${i}`,
        toInitiativeId: `v-to-${i}`,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    const healthyDeps: InitiativeDependency[] = Array.from(
      { length: 3 },
      (_, i) => ({
        id: `dep-h-${i}`,
        workspaceId: WS_ID,
        fromInitiativeId: `h-from-${i}`,
        toInitiativeId: `h-to-${i}`,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const mixedPositions = new Map<string, InitiativePosition>();
    const mixedDates = new Map<string, InitiativeDates>();
    const mixedKrMap = new Map<string, string>();

    for (let i = 0; i < 7; i++) {
      mixedPositions.set(`v-from-${i}`, { leftPx: 100, widthPx: 80, topPx: i * 60 });
      mixedPositions.set(`v-to-${i}`, { leftPx: 140, widthPx: 80, topPx: i * 60 + 120 });
      // Violated: to starts before from ends.
      mixedDates.set(`v-from-${i}`, { startDate: "2026-01-01", endDate: "2026-03-31" });
      mixedDates.set(`v-to-${i}`, { startDate: "2026-01-15", endDate: "2026-06-30" });
      mixedKrMap.set(`v-from-${i}`, `kr-v-from-${i}`);
      mixedKrMap.set(`v-to-${i}`, `kr-v-to-${i}`);
    }
    for (let i = 0; i < 3; i++) {
      mixedPositions.set(`h-from-${i}`, { leftPx: 500, widthPx: 80, topPx: i * 60 });
      mixedPositions.set(`h-to-${i}`, { leftPx: 700, widthPx: 80, topPx: i * 60 + 120 });
      // Healthy: to starts after from ends.
      mixedDates.set(`h-from-${i}`, { startDate: "2026-01-01", endDate: "2026-03-31" });
      mixedDates.set(`h-to-${i}`, { startDate: "2026-04-01", endDate: "2026-06-30" });
      mixedKrMap.set(`h-from-${i}`, `kr-h-from-${i}`);
      mixedKrMap.set(`h-to-${i}`, `kr-h-to-${i}`);
    }

    mockDeps([...violatedDeps, ...healthyDeps]);
    mockPrefs({ showAllRoadmapDependencies: true });

    const { container } = renderWithProviders(
      <RoadmapDependencyLayer
        {...defaultProps}
        initiativePositions={mixedPositions}
        initiativeDates={mixedDates}
        initiativeKrMap={mixedKrMap}
      />,
    );

    await screen.findByTestId("roadmap-dep-layer");

    // Banner still shows as a summary...
    expect(
      await screen.findByText(/dependency violations/i),
    ).toBeInTheDocument();

    // ...but every arrow (violated AND healthy) still renders instead of
    // being suppressed by banner mode.
    await waitFor(() => {
      expect(container.querySelectorAll("path[aria-label]").length).toBe(10);
    });
  });
});
