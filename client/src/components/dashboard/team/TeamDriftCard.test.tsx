import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { TeamDriftCard, type TeamDriftFinding } from "./TeamDriftCard";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const FIXTURE: TeamDriftFinding[] = [
  {
    id: "f1",
    title: 'PR cadence dropped 38% — most affected: "Decide on LLM"',
    severity: "red",
    when: "2h ago",
  },
  {
    id: "f2",
    title: "Total active users is flat — KR may slip",
    severity: "amber",
    when: "1d ago",
  },
  {
    id: "f3",
    title: "Devon needs your sign-off on schema",
    severity: "violet",
    when: "1d ago",
  },
];

describe("TeamDriftCard", () => {
  it("renders the card title", () => {
    renderWithProviders(<TeamDriftCard findings={FIXTURE} />);
    expect(screen.getByText("Drift on this team")).toBeInTheDocument();
  });

  it("renders one row per finding", () => {
    renderWithProviders(<TeamDriftCard findings={FIXTURE} />);
    expect(screen.getAllByTestId("team-drift-row")).toHaveLength(3);
  });

  it("exposes data-severity per row", () => {
    renderWithProviders(<TeamDriftCard findings={FIXTURE} />);
    const rows = screen.getAllByTestId("team-drift-row");
    expect(rows[0].dataset.severity).toBe("red");
    expect(rows[1].dataset.severity).toBe("amber");
    expect(rows[2].dataset.severity).toBe("violet");
  });

  it("renders title + when per finding", () => {
    renderWithProviders(<TeamDriftCard findings={FIXTURE} />);
    expect(screen.getByText(/PR cadence dropped 38%/)).toBeInTheDocument();
    expect(screen.getByText("2H AGO")).toBeInTheDocument();
  });

  it("renders the empty state when findings is empty", () => {
    renderWithProviders(<TeamDriftCard findings={[]} />);
    expect(screen.getByTestId("team-drift-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/No drift findings on this team\./),
    ).toBeInTheDocument();
  });
});
