import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { TeamKeyResultsCard, type TeamKr } from "./TeamKeyResultsCard";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const FIXTURE: TeamKr[] = [
  {
    id: "kr1",
    title: "AI assistant beta launches with ≥ 50 design partners",
    ownerName: "Devon R.",
    progressPct: 64,
    status: "on_track",
    targetValue: 50,
    currentValue: 32,
  },
  {
    id: "kr2",
    title: "Activation rate ≥ 38%",
    ownerName: "Sohaib",
    progressPct: 42,
    status: "at_risk",
    targetValue: 38,
    currentValue: 24,
  },
  {
    id: "kr3",
    title: "Cost per AI product < $4k",
    ownerName: "Mira K.",
    progressPct: 18,
    status: "overdue",
    targetValue: 4000,
    currentValue: 6720,
  },
];

describe("TeamKeyResultsCard", () => {
  it("renders the card title", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={vi.fn()} />,
    );
    expect(screen.getByText("Team Key Results")).toBeInTheDocument();
  });

  it("renders one row per KR", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={vi.fn()} />,
    );
    expect(screen.getAllByTestId("team-kr-row")).toHaveLength(3);
  });

  it("renders the status badge label per status", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={vi.fn()} />,
    );
    const badges = screen.getAllByTestId("team-kr-status-badge");
    expect(badges[0]).toHaveTextContent("ON TRACK");
    expect(badges[1]).toHaveTextContent("AT RISK");
    expect(badges[2]).toHaveTextContent("OVERDUE");
  });

  it("spells a status with no palette of its own in words, not as the enum", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={[{ ...FIXTURE[0], status: "not_started" }]} onKrClick={vi.fn()} />,
    );
    expect(screen.getByTestId("team-kr-status-badge")).toHaveTextContent("NOT STARTED");
  });

  it("renders the owner name per row", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={vi.fn()} />,
    );
    expect(screen.getByText("Devon R.")).toBeInTheDocument();
    expect(screen.getByText("Sohaib")).toBeInTheDocument();
  });

  it("renders progress percentages", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={vi.fn()} />,
    );
    expect(screen.getByText("64%")).toBeInTheDocument();
    expect(screen.getByText("42%")).toBeInTheDocument();
    expect(screen.getByText("18%")).toBeInTheDocument();
  });

  it("formats numeric values with thousands separators", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={vi.fn()} />,
    );
    expect(screen.getByText(/6,720 \/ 4,000/)).toBeInTheDocument();
  });

  it("a Key Result nobody measured says no baseline yet, with no 0 and no percent", () => {
    const unmeasured: TeamKr = {
      id: "kr4",
      title: "Triple weekly active users",
      ownerName: "Sohaib",
      progressPct: 0,
      status: "not_started",
      targetValue: 900,
      currentValue: null,
    };
    renderWithProviders(
      <TeamKeyResultsCard krs={[FIXTURE[0], unmeasured]} onKrClick={vi.fn()} />,
    );
    const [measuredRow, row] = screen.getAllByTestId("team-kr-row");
    expect(row).toHaveTextContent("No baseline yet / 900");
    expect(row).not.toHaveTextContent("%");
    expect(row.textContent).not.toMatch(/\b0\b/);
    // A measured row renders as before.
    expect(measuredRow).toHaveTextContent("32 / 50");
    expect(measuredRow).toHaveTextContent("64%");
  });

  it("fires onKrClick with the row id when clicked", () => {
    const onKrClick = vi.fn();
    renderWithProviders(
      <TeamKeyResultsCard krs={FIXTURE} onKrClick={onKrClick} />,
    );
    const rows = screen.getAllByTestId("team-kr-row");
    fireEvent.click(rows[2]);
    expect(onKrClick).toHaveBeenCalledWith("kr3");
  });

  it("renders the empty state when krs is empty", () => {
    renderWithProviders(
      <TeamKeyResultsCard krs={[]} onKrClick={vi.fn()} />,
    );
    expect(screen.getByTestId("team-key-results-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/No KRs in this team yet\./),
    ).toBeInTheDocument();
  });

  it("renders an empty-state CTA when emptyCta is provided", () => {
    renderWithProviders(
      <TeamKeyResultsCard
        krs={[]}
        onKrClick={vi.fn()}
        emptyCta={{ label: "Create one in Plans", href: "/plans" }}
      />,
    );
    const cta = screen.getByTestId("team-key-results-empty-cta");
    expect(cta).toBeInTheDocument();
    expect(cta).toHaveTextContent("Create one in Plans");
    expect(cta).toHaveAttribute("href", "/plans");
    // fails_when=wouter's Link renders its own anchor around this one
    expect(cta.parentElement?.closest("a")).toBeNull();
  });
});
