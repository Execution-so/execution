import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import { TeamContextBar, type TeamContextTeam } from "./TeamContextBar";

beforeEach(() => {
  (posthog.capture as ReturnType<typeof vi.fn>).mockClear();
});

const FIXTURE: TeamContextTeam[] = [
  { id: "eng", name: "Engineering", color: "#8B5CF6", isPrimary: true },
  { id: "prod", name: "Product", color: "#EC4899" },
  { id: "gtm", name: "GTM", color: "#06B6D4" },
];

describe("TeamContextBar", () => {
  it("returns null when teams is empty (does not render chrome)", () => {
    const { container } = renderWithProviders(
      <TeamContextBar teams={[]} activeTeamId="x" onTeamSwitch={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders a chip per team", () => {
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("team-context-chip")).toHaveLength(3);
    expect(screen.getByText("Engineering")).toBeInTheDocument();
    expect(screen.getByText("Product")).toBeInTheDocument();
    expect(screen.getByText("GTM")).toBeInTheDocument();
  });

  it("marks the active team with aria-pressed=true and data-active=true", () => {
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={vi.fn()}
      />,
    );
    const chips = screen.getAllByTestId("team-context-chip");
    const engChip = chips.find((c) => c.dataset.teamId === "eng");
    expect(engChip).toBeDefined();
    expect(engChip!.dataset.active).toBe("true");
    expect(engChip!.getAttribute("aria-pressed")).toBe("true");
    expect(engChip!.getAttribute("aria-current")).toBe("page");

    const prodChip = chips.find((c) => c.dataset.teamId === "prod");
    expect(prodChip!.dataset.active).toBe("false");
    expect(prodChip!.getAttribute("aria-pressed")).toBe("false");
  });

  it("calls onTeamSwitch when an inactive chip is clicked", () => {
    const onTeamSwitch = vi.fn();
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={onTeamSwitch}
      />,
    );
    const chips = screen.getAllByTestId("team-context-chip");
    const prodChip = chips.find((c) => c.dataset.teamId === "prod")!;
    fireEvent.click(prodChip);
    expect(onTeamSwitch).toHaveBeenCalledWith("prod");
    expect(onTeamSwitch).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onTeamSwitch when the active chip is clicked", () => {
    const onTeamSwitch = vi.fn();
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={onTeamSwitch}
      />,
    );
    const chips = screen.getAllByTestId("team-context-chip");
    const engChip = chips.find((c) => c.dataset.teamId === "eng")!;
    fireEvent.click(engChip);
    expect(onTeamSwitch).not.toHaveBeenCalled();
  });

  it("renders the PRIMARY badge on the primary team chip only", () => {
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={vi.fn()}
      />,
    );
    const primaryBadges = screen.getAllByTestId("team-context-chip-primary");
    expect(primaryBadges).toHaveLength(1);
  });

  it("renders the emoji prefix when provided", () => {
    const teamsWithEmoji: TeamContextTeam[] = [
      { id: "eng", name: "Engineering", emoji: "🚀" },
    ];
    renderWithProviders(
      <TeamContextBar
        teams={teamsWithEmoji}
        activeTeamId="eng"
        onTeamSwitch={vi.fn()}
      />,
    );
    const chip = screen.getByTestId("team-context-chip");
    expect(chip).toHaveTextContent("🚀");
  });

  it("emits dashboard_team_switched on switch with fromTeamId/toTeamId/workspaceId", () => {
    const onTeamSwitch = vi.fn();
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={onTeamSwitch}
        workspaceId="ws_42"
      />,
    );
    const chips = screen.getAllByTestId("team-context-chip");
    const prodChip = chips.find((c) => c.dataset.teamId === "prod")!;
    fireEvent.click(prodChip);
    expect(posthog.capture).toHaveBeenCalledWith("dashboard_team_switched", {
      fromTeamId: "eng",
      toTeamId: "prod",
      workspaceId: "ws_42",
    });
  });

  it("does NOT emit dashboard_team_switched when clicking the already-active chip", () => {
    renderWithProviders(
      <TeamContextBar
        teams={FIXTURE}
        activeTeamId="eng"
        onTeamSwitch={vi.fn()}
        workspaceId="ws_42"
      />,
    );
    const chips = screen.getAllByTestId("team-context-chip");
    const engChip = chips.find((c) => c.dataset.teamId === "eng")!;
    fireEvent.click(engChip);
    expect(posthog.capture).not.toHaveBeenCalled();
  });
});
