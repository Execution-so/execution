import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { tokens } from "@/lib/design-tokens";

// Mock density so each test pins a known density without booting the
// real user-prefs pipeline. Tests that need a different density override
// this via `mockDensity.mockReturnValue(...)` in `beforeEach`.
const mockDensity = vi.fn(() => ({
  rowGap: 4,
  rowPadY: 12,
  cardPad: 16,
  cardStackGap: 16,
}));
vi.mock("@/hooks/use-density", () => ({
  useDensity: () => mockDensity(),
}));

import {
  InitiativeStatusRow,
  type InitiativeStatusStat,
} from "./InitiativeStatusRow";

const FIXTURE: InitiativeStatusStat[] = [
  { label: "Active", value: 8, color: "#3B82F6", icon: "circle-dot", sub: "4 owned by you" },
  { label: "Blocked", value: 1, color: "#F87171", icon: "circle-x", sub: "1 owned by you", urgent: true },
  { label: "Planned", value: 3, color: "#9CA3AF", icon: "circle", sub: "starts in 2 wks" },
  { label: "Completed", value: 4, color: "#34D399", icon: "circle-check", sub: "this quarter" },
];

beforeEach(() => {
  mockDensity.mockReturnValue({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 });
});

describe("InitiativeStatusRow", () => {
  it("renders all four tiles with their labels, counts, and sub-text", () => {
    renderWithProviders(<InitiativeStatusRow stats={FIXTURE} />);
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(screen.getByText("Planned")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("8")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("4 owned by you")).toBeInTheDocument();
    expect(screen.getByText("starts in 2 wks")).toBeInTheDocument();
  });

  it("marks the urgent tile via data-urgent, with no boxed background on any tile (G2: ruled, not boxed)", () => {
    renderWithProviders(<InitiativeStatusRow stats={FIXTURE} />);
    const blocked = screen.getByTestId("initiative-status-tile-blocked");
    expect(blocked.getAttribute("data-urgent")).toBe("true");
    expect(blocked.style.background).toBe("");

    const active = screen.getByTestId("initiative-status-tile-active");
    expect(active.getAttribute("data-urgent")).toBe("false");
    expect(active.style.background).toBe("");
  });

  it("rules the row off with a top hairline and wraps 2x2 below md (G9), 4-across at md+", () => {
    renderWithProviders(<InitiativeStatusRow stats={FIXTURE} />);
    const topProbe = document.createElement("div");
    topProbe.style.borderTop = `1px solid ${tokens.border.subtle}`;

    const row = screen.getByTestId("initiative-status-row");
    expect(row.style.borderTop).toBe(topProbe.style.borderTop);
    expect(row.className).toContain("grid-cols-2");
    expect(row.className).toContain("md:grid-cols-4");
  });

  it("renders with an empty stats array without crashing", () => {
    renderWithProviders(<InitiativeStatusRow stats={[]} />);
    expect(screen.getByTestId("initiative-status-row")).toBeInTheDocument();
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
  });

  it("respects compact density for tile padding and row gap", () => {
    mockDensity.mockReturnValue({ rowGap: 2, rowPadY: 8, cardPad: 12, cardStackGap: 12 });
    renderWithProviders(<InitiativeStatusRow stats={FIXTURE} />);
    const row = screen.getByTestId("initiative-status-row");
    expect(row.style.gap).toBe("12px");
    const active = screen.getByTestId("initiative-status-tile-active");
    expect(active.style.paddingTop).toBe("12px");
    expect(active.style.paddingRight).toBe("14px");
    expect(active.style.paddingBottom).toBe("12px");
    expect(active.style.paddingLeft).toBe("0px");
  });

  it("respects spacious density for tile padding and row gap", () => {
    mockDensity.mockReturnValue({ rowGap: 8, rowPadY: 16, cardPad: 24, cardStackGap: 24 });
    renderWithProviders(<InitiativeStatusRow stats={FIXTURE} />);
    const row = screen.getByTestId("initiative-status-row");
    expect(row.style.gap).toBe("24px");
    const active = screen.getByTestId("initiative-status-tile-active");
    expect(active.style.paddingTop).toBe("24px");
    expect(active.style.paddingRight).toBe("26px");
    expect(active.style.paddingBottom).toBe("24px");
    expect(active.style.paddingLeft).toBe("0px");
  });
});
