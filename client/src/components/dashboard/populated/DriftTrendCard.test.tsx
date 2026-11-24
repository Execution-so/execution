import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { DriftTrendCard, type DriftTrendCardProps } from "./DriftTrendCard";

const SERIES_30 = [
  22, 24, 21, 25, 28, 26, 30, 32, 29, 34, 38, 36, 40, 42, 38, 45, 48, 44, 46, 49, 52, 50, 48,
  51, 53, 49, 46, 48, 50, 47,
];

function render(over: Partial<DriftTrendCardProps> = {}) {
  return renderWithProviders(
    <DriftTrendCard
      series={SERIES_30}
      period="30d"
      score={47}
      severity="MEDIUM"
      delta={31}
      onPeriodChange={vi.fn()}
      {...over}
    />,
  );
}

describe("DriftTrendCard", () => {
  it("renders the card heading and chart for a 30-day series", () => {
    render();
    expect(screen.getByRole("heading", { level: 2, name: "Drift trend" })).toBeInTheDocument();
    expect(screen.getByTestId("drift-trend-chart")).toBeInTheDocument();
  });

  it("renders the current score, severity, and delta", () => {
    render();
    expect(screen.getByTestId("drift-trend-score")).toHaveTextContent("47");
    expect(screen.getByTestId("drift-trend-severity")).toHaveTextContent("MEDIUM");
    expect(screen.getByTestId("drift-trend-delta")).toHaveTextContent("+31%");
  });

  it("renders a negative delta with no extra + sign in steady ink", () => {
    render({ delta: -12 });
    const delta = screen.getByTestId("drift-trend-delta");
    expect(delta).toHaveTextContent("-12%");
    expect(delta.className).toContain("text-(--steady)");
  });

  it("marks the active period tab with aria-selected=true and the kit sel class", () => {
    render();
    const active = screen.getByTestId("drift-trend-period-30d");
    expect(active).toHaveAttribute("aria-selected", "true");
    expect(active.classList.contains("sel")).toBe(true);
    const idle = screen.getByTestId("drift-trend-period-7d");
    expect(idle).toHaveAttribute("aria-selected", "false");
    expect(idle.classList.contains("sel")).toBe(false);
  });

  it("calls onPeriodChange when a different period is clicked", () => {
    const handler = vi.fn();
    render({ onPeriodChange: handler });
    fireEvent.click(screen.getByTestId("drift-trend-period-7d"));
    expect(handler).toHaveBeenCalledWith("7d");
  });

  it("wears the editorial kit: .card frame, rulehead h2 with the period seg in .actions, serif score, severity stamp, delta in drift ink, chart fills the width, no inline style", () => {
    const { container } = render();
    const root = screen.getByTestId("drift-trend-card");
    expect(root.classList.contains("card")).toBe(true);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    const h2 = screen.getByRole("heading", { level: 2, name: "Drift trend" });
    expect(h2.parentElement?.classList.contains("rulehead")).toBe(true);
    const seg = screen.getByRole("tablist", { name: "Drift trend period" });
    expect(seg.classList.contains("seg")).toBe(true);
    expect(seg.parentElement?.classList.contains("actions")).toBe(true);
    expect(screen.getByTestId("drift-trend-score").classList.contains("display")).toBe(true);
    expect(screen.getByTestId("drift-trend-severity")).toHaveClass("stamp", "stamp-caution");
    expect(screen.getByTestId("drift-trend-delta").className).toContain("text-(--drift)");
    expect(screen.getByText("vs prior period").classList.contains("caption")).toBe(true);
    expect(screen.getByTestId("drift-trend-chart").getAttribute("class")).toContain("w-full");
  });

  it("maps LOW to a steady stamp and HIGH to a drift stamp", () => {
    const { unmount } = render({ severity: "LOW" });
    expect(screen.getByTestId("drift-trend-severity")).toHaveClass("stamp", "stamp-steady");
    unmount();
    render({ severity: "HIGH" });
    expect(screen.getByTestId("drift-trend-severity")).toHaveClass("stamp", "stamp-drift");
  });

  it("adds no .card class when frame is none (Momentum owns the frame)", () => {
    render({ frame: "none" });
    expect(screen.getByTestId("drift-trend-card").classList.contains("card")).toBe(false);
  });

  it("renders the insufficient-history note in Pace voice on the kit when series.length < 7", () => {
    const { container } = render({ series: [10, 12, 15], period: "7d", delta: 0 });
    const note = screen.getByTestId("drift-trend-card-insufficient-history");
    expect(note).toHaveAttribute("role", "status");
    expect(note).toHaveTextContent(/The trend appears after seven days of drift scores/);
    expect(note.classList.contains("caption")).toBe(true);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    expect(screen.queryByTestId("drift-trend-chart")).toBeNull();
  });

  it("renders the chart at series.length === 7 (boundary)", () => {
    render({ series: [10, 12, 15, 18, 22, 25, 28], period: "7d", delta: 5 });
    expect(screen.getByTestId("drift-trend-chart")).toBeInTheDocument();
    expect(screen.queryByTestId("drift-trend-card-insufficient-history")).toBeNull();
  });
});
