import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { InitiativeFilterPills } from "./InitiativeFilterPills";

describe("InitiativeFilterPills", () => {
  const counts = {
    active: 11,
    planned: 8,
    blocked: 2,
    drifting: 1,
    completed: 14,
    overdue: 3,
    total: 36,
  };

  it("renders all 6 pills with their counts", () => {
    render(<InitiativeFilterPills active="All" counts={counts} onChange={() => {}} />);
    for (const key of ["all", "active", "planned", "blocked", "completed", "overdue"]) {
      expect(screen.getByTestId(`initiative-filter-${key}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId("initiative-filter-all").textContent).toContain("36");
    expect(screen.getByTestId("initiative-filter-blocked").textContent).toContain("2");
    expect(screen.getByTestId("initiative-filter-overdue").textContent).toContain("3");
  });

  it("scrolls inside its own box on narrow viewports instead of widening the page", () => {
    // Five pills measured 471px at a 393px viewport; the group must cap at
    // its container and scroll, as its docblock promises.
    render(<InitiativeFilterPills active="All" counts={counts} onChange={() => {}} />);
    const group = screen.getByTestId("initiative-filter-pills");
    expect(group).toHaveStyle({ maxWidth: "100%", overflowX: "auto" });
  });

  it("calls onChange with the next filter when a pill is clicked", () => {
    const onChange = vi.fn();
    render(<InitiativeFilterPills active="All" counts={counts} onChange={onChange} />);
    act(() => {
      screen.getByTestId("initiative-filter-blocked").click();
    });
    expect(onChange).toHaveBeenCalledWith("Blocked");
  });

  it("calls onChange with Overdue when the overdue pill is clicked", () => {
    const onChange = vi.fn();
    render(<InitiativeFilterPills active="All" counts={counts} onChange={onChange} />);
    act(() => {
      screen.getByTestId("initiative-filter-overdue").click();
    });
    expect(onChange).toHaveBeenCalledWith("Overdue");
  });
});
