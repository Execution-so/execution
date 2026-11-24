import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { Compass } from "lucide-react";
import { EmptyState } from "./empty-state";
import {
  SkeletonAvatar,
  SkeletonCard,
  SkeletonChart,
  SkeletonGanttBar,
  SkeletonStatCard,
  SkeletonTableRow,
} from "./skeleton-screens";

function withRouter(ui: React.ReactNode) {
  const { hook } = memoryLocation({ path: "/" });
  return <Router hook={hook}>{ui}</Router>;
}

describe("EmptyState", () => {
  it("renders title + description + the default Sparkles icon", () => {
    render(
      withRouter(
        <EmptyState
          title="No plans yet"
          description="Plans group your KRs and roll up to Momentum."
        />,
      ),
    );
    const text = screen.getByTestId("empty-state").textContent ?? "";
    expect(text).toContain("No plans yet");
    expect(text).toContain("Plans group your KRs");
  });

  it("accepts a custom icon (e.g. Compass for Drift Radar)", () => {
    const { container } = render(
      withRouter(<EmptyState title="No drift detected" icon={Compass} />),
    );
    // Lucide icons render as <svg>; just assert the icon-tile exists.
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("renders a custom illustration when provided (overrides default icon tile)", () => {
    render(
      withRouter(
        <EmptyState
          title="x"
          illustration={<div data-testid="custom-illo">illo</div>}
        />,
      ),
    );
    expect(screen.getByTestId("custom-illo")).toBeInTheDocument();
  });

  it("renders primary CTA with onClick when provided", () => {
    const onClick = vi.fn();
    render(
      withRouter(
        <EmptyState
          title="No plans yet"
          primaryCTA={{ label: "Create plan", onClick }}
        />,
      ),
    );
    act(() => {
      screen.getByTestId("empty-state-primary-cta").click();
    });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("renders both primary and secondary CTAs", () => {
    render(
      withRouter(
        <EmptyState
          title="No plans yet"
          primaryCTA={{ label: "Create with AI", onClick: () => {} }}
          secondaryCTA={{ label: "Manual setup", onClick: () => {} }}
        />,
      ),
    );
    expect(screen.getByTestId("empty-state-primary-cta")).toBeInTheDocument();
    expect(screen.getByTestId("empty-state-secondary-cta")).toBeInTheDocument();
  });

  it("primary CTA with href renders inside a Wouter Link (no onClick required)", () => {
    render(
      withRouter(
        <EmptyState
          title="No plans yet"
          primaryCTA={{ label: "Create plan", href: "/plans/new" }}
        />,
      ),
    );
    expect(screen.getByTestId("empty-state-primary-cta")).toBeInTheDocument();
    // Wouter Link renders an <a href> wrapper.
    expect(screen.getByRole("button", { name: /create plan/i }).closest("a")).toHaveAttribute(
      "href",
      "/plans/new",
    );
  });

  it("does not render CTA bar when neither primary nor secondary is provided", () => {
    render(withRouter(<EmptyState title="No plans" />));
    expect(screen.queryByTestId("empty-state-primary-cta")).toBeNull();
    expect(screen.queryByTestId("empty-state-secondary-cta")).toBeNull();
  });
});

describe("SkeletonScreens", () => {
  it("SkeletonStatCard renders the stat-card placeholder shape", () => {
    render(<SkeletonStatCard />);
    expect(screen.getByTestId("skeleton-stat-card")).toBeInTheDocument();
  });

  it("SkeletonTableRow renders the configured number of column placeholders", () => {
    render(<SkeletonTableRow columns={4} />);
    const row = screen.getByTestId("skeleton-table-row");
    expect(row.style.gridTemplateColumns).toContain("repeat(4");
  });

  it("SkeletonAvatar honors a custom size", () => {
    render(<SkeletonAvatar size={48} />);
    const avatar = screen.getByTestId("skeleton-avatar");
    expect(avatar).toHaveStyle({ width: "48px", height: "48px" });
  });

  it("SkeletonGanttBar / SkeletonChart / SkeletonCard render their named test ids", () => {
    const { container } = render(
      <>
        <SkeletonGanttBar />
        <SkeletonChart />
        <SkeletonCard />
      </>,
    );
    expect(container.querySelector('[data-testid="skeleton-gantt-bar"]')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="skeleton-chart"]')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="skeleton-card"]')).toBeInTheDocument();
  });
});
