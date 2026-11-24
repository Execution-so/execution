import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { InitiativeStatusSummary } from "./InitiativeStatusSummary";

describe("InitiativeStatusSummary", () => {
  const counts = {
    active: 11,
    planned: 8,
    blocked: 2,
    drifting: 1,
    completed: 14,
    overdue: 3,
    total: 36,
  };

  it("renders all five status cards with the supplied counts", () => {
    render(<InitiativeStatusSummary counts={counts} />);
    expect(screen.getByTestId("initiative-status-summary")).toBeInTheDocument();
    for (const key of ["active", "planned", "blocked", "drifting", "completed"] as const) {
      expect(screen.getByTestId(`initiative-summary-${key}`)).toBeInTheDocument();
    }
    // Big number tile reads the count for its bucket
    expect(screen.getByTestId("initiative-summary-active").textContent).toContain("11");
    expect(screen.getByTestId("initiative-summary-blocked").textContent).toContain("2");
    expect(screen.getByTestId("initiative-summary-drifting").textContent).toContain("1");
  });

  it("highlights the matching card when a filter is active", () => {
    const { container, rerender } = render(
      <InitiativeStatusSummary counts={counts} highlight={null} />,
    );
    const blockedCardBefore = container.querySelector(
      '[data-testid="initiative-summary-blocked"]',
    ) as HTMLElement;
    const beforeBorder = blockedCardBefore.style.borderColor;

    rerender(<InitiativeStatusSummary counts={counts} highlight="blocked" />);
    const blockedCardAfter = container.querySelector(
      '[data-testid="initiative-summary-blocked"]',
    ) as HTMLElement;
    expect(blockedCardAfter.style.borderColor).not.toBe(beforeBorder);
  });
});
