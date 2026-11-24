import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { DriftSignalsCard, type DriftSignal } from "./DriftSignalsCard";

const FIXTURE: DriftSignal[] = [
  { name: "Goal Drift", weight: 15, score: 38 },
  { name: "Execution Drift", weight: 30, score: 62 },
  { name: "Momentum Drift", weight: 25, score: 74 },
  { name: "Focus Drift", weight: 20, score: 41 },
  { name: "Owner Engagement", weight: 10, score: 28 },
];

describe("DriftSignalsCard", () => {
  it("wears the editorial kit; the bar-fill width is the only inline style", () => {
    renderWithProviders(
      <DriftSignalsCard signals={FIXTURE} totalScore={47} onHowItWorks={vi.fn()} />,
    );
    const root = screen.getByTestId("drift-signals-card");
    expect(root).toHaveClass("card");
    // DESIGN.md 0.6: no inline style except a truly dynamic, non-colour value.
    const styled = Array.from(root.querySelectorAll("[style]"));
    expect(styled).toHaveLength(FIXTURE.length);
    for (const el of styled) expect(el).toHaveAttribute("data-testid", "drift-signal-bar-fill");
    expect(
      screen.getByRole("heading", { level: 2, name: /Drift signals/i }).parentElement,
    ).toHaveClass("rulehead");
    expect(screen.getByTestId("drift-signals-how-it-works")).toHaveClass("btn", "btn-line", "btn-sm");
    // Tone follows the score, same thresholds as the Momentum rail: >=70 drift, >=40 caution, else accent.
    const rows = screen.getAllByTestId("drift-signal-row");
    expect(rows[0]).toHaveClass("row");
    expect(rows[0].querySelector(".stamp")).toHaveClass("stamp-accent");
    expect(rows[1].querySelector(".stamp")).toHaveClass("stamp-caution");
    expect(rows[2].querySelector(".stamp")).toHaveClass("stamp-drift");
    const fills = screen.getAllByTestId("drift-signal-bar-fill");
    expect(fills[2]).toHaveClass("drift");
    expect(fills[2].parentElement).toHaveClass("bar");
  });

  it("renders one row per signal", () => {
    renderWithProviders(
      <DriftSignalsCard signals={FIXTURE} totalScore={47} onHowItWorks={vi.fn()} />,
    );
    expect(screen.getAllByTestId("drift-signal-row")).toHaveLength(5);
  });

  it("renders the total weighted score in the header", () => {
    renderWithProviders(
      <DriftSignalsCard signals={FIXTURE} totalScore={47} onHowItWorks={vi.fn()} />,
    );
    expect(screen.getByTestId("drift-signals-total")).toHaveTextContent("47/100");
  });

  it("fires onHowItWorks when the link is clicked", () => {
    const handler = vi.fn();
    renderWithProviders(
      <DriftSignalsCard signals={FIXTURE} totalScore={47} onHowItWorks={handler} />,
    );
    fireEvent.click(screen.getByTestId("drift-signals-how-it-works"));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("renders progressbar aria attributes per signal", () => {
    renderWithProviders(
      <DriftSignalsCard signals={FIXTURE} totalScore={47} onHowItWorks={vi.fn()} />,
    );
    const bars = screen.getAllByRole("progressbar");
    expect(bars).toHaveLength(5);
    expect(bars[0]).toHaveAttribute("aria-valuenow", "38");
    expect(bars[0]).toHaveAttribute("aria-valuemax", "100");
    expect(bars[2]).toHaveAttribute("aria-valuenow", "74");
  });

  it("clamps over-100 and under-0 scores when setting bar width", () => {
    renderWithProviders(
      <DriftSignalsCard
        signals={[
          { name: "X", weight: 10, score: 150 },
          { name: "Y", weight: 10, score: -50 },
        ]}
        totalScore={47}
        onHowItWorks={vi.fn()}
      />,
    );
    const fills = screen.getAllByTestId("drift-signal-bar-fill");
    expect((fills[0] as HTMLElement).style.width).toBe("100%");
    expect((fills[1] as HTMLElement).style.width).toBe("0%");
  });

  it("renders the empty hint when every signal is at score 0", () => {
    const zeroed = FIXTURE.map((s) => ({ ...s, score: 0 }));
    renderWithProviders(
      <DriftSignalsCard signals={zeroed} totalScore={0} onHowItWorks={vi.fn()} />,
    );
    expect(screen.getByTestId("drift-signals-empty-hint")).toBeInTheDocument();
    expect(
      screen.getByText(/Awaiting first signal\. Connect more integrations/i),
    ).toBeInTheDocument();
  });

  it("does not render the empty hint when any signal has a non-zero score", () => {
    renderWithProviders(
      <DriftSignalsCard signals={FIXTURE} totalScore={47} onHowItWorks={vi.fn()} />,
    );
    expect(screen.queryByTestId("drift-signals-empty-hint")).toBeNull();
  });
});
