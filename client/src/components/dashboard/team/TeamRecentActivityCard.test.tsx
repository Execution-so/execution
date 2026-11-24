import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import {
  TeamRecentActivityCard,
  type TeamActivityEvent,
} from "./TeamRecentActivityCard";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const FIXTURE: TeamActivityEvent[] = [
  {
    id: "e1",
    actorName: "Devon R.",
    verb: "updated",
    targetLabel: 'KR "AI assistant beta"',
    when: "12m ago",
  },
  {
    id: "e2",
    actorName: "Sohaib",
    verb: "commented on",
    targetLabel: 'Initiative "Finish corporate site"',
    when: "2h ago",
  },
  {
    id: "e3",
    actorName: "Mira K.",
    verb: "merged",
    targetLabel: "4 PRs",
    when: "1d ago",
  },
];

describe("TeamRecentActivityCard", () => {
  it("renders the card title", () => {
    renderWithProviders(<TeamRecentActivityCard events={FIXTURE} />);
    expect(screen.getByText("Recent activity")).toBeInTheDocument();
  });

  it("renders one row per event", () => {
    renderWithProviders(<TeamRecentActivityCard events={FIXTURE} />);
    expect(screen.getAllByTestId("team-recent-activity-row")).toHaveLength(3);
  });

  it("renders actor + verb + target", () => {
    renderWithProviders(<TeamRecentActivityCard events={FIXTURE} />);
    expect(screen.getByText("Devon R.")).toBeInTheDocument();
    expect(screen.getByText(/updated/)).toBeInTheDocument();
    expect(screen.getByText(/AI assistant beta/)).toBeInTheDocument();
  });

  it("renders when timestamp per row", () => {
    renderWithProviders(<TeamRecentActivityCard events={FIXTURE} />);
    expect(screen.getByText("12m ago")).toBeInTheDocument();
    expect(screen.getByText("2h ago")).toBeInTheDocument();
  });

  it("renders the empty state when events is empty", () => {
    renderWithProviders(<TeamRecentActivityCard events={[]} />);
    expect(
      screen.getByTestId("team-recent-activity-empty"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No recent activity on this team\./),
    ).toBeInTheDocument();
  });

  it("renders a row with an href as a link to that entity", () => {
    const linked: TeamActivityEvent[] = [
      { id: "e9", actorName: "Devon R.", verb: "created", targetLabel: "Finish corporate site", when: "5m ago", href: "/initiatives/i9" },
    ];
    renderWithProviders(<TeamRecentActivityCard events={linked} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/initiatives/i9");
  });

  it("renders rows without an href as plain text, no link", () => {
    renderWithProviders(<TeamRecentActivityCard events={FIXTURE} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
