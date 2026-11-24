import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { InsightsSkeletonCard } from "./InsightsSkeletonCard";

describe("InsightsSkeletonCard", () => {
  it("renders the Drift signals header with NO DATA YET tag", () => {
    renderWithProviders(<InsightsSkeletonCard />);
    expect(screen.getByText("Drift signals")).toBeInTheDocument();
    expect(screen.getByText("NO DATA YET")).toBeInTheDocument();
  });

  it("renders the overlay copy explaining when data will arrive", () => {
    renderWithProviders(<InsightsSkeletonCard />);
    expect(
      screen.getByText(
        /Pace's read will start tomorrow morning after a full day of activity/i,
      ),
    ).toBeInTheDocument();
  });

  it("renders the backfill hint", () => {
    renderWithProviders(<InsightsSkeletonCard />);
    expect(
      screen.getByText(
        /Connect GitHub or Slack to backfill the last 30 days/i,
      ),
    ).toBeInTheDocument();
  });

  it("wears the editorial kit, not inline v2 styles", () => {
    // .card shell, .rulehead header with a .stamp-quiet tag; the only
    // inline style allowed is none (the chart is an SVG with kit tokens).
    renderWithProviders(<InsightsSkeletonCard />);
    const root = screen.getByTestId("insights-skeleton-card");
    expect(root).toHaveClass("card");
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 2, name: /Drift signals/i }).parentElement).toHaveClass("rulehead");
    expect(screen.getByText("NO DATA YET")).toHaveClass("stamp", "stamp-quiet");
  });

  it("renders the mock chart container", () => {
    renderWithProviders(<InsightsSkeletonCard />);
    expect(screen.getByTestId("insights-skeleton-chart")).toBeInTheDocument();
  });
});
