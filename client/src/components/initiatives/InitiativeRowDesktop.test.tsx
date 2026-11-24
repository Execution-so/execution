import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { InitiativeRowDesktop } from "./InitiativeRowDesktop";
import type { Initiative } from "@/hooks/use-api";

// InitiativeRowDesktop calls useDensity() (which reads user prefs via
// AuthContext/React Query). Mock it to a fixed bundle so the row can render
// standalone, same pattern as density-application.test.tsx.
vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 2, rowPadY: 8, cardPad: 12, cardStackGap: 12 }),
}));

const fakeInitiative = {
  id: "init-1",
  workspaceId: "ws-1",
  title: "Test initiative",
  description: "Some description",
  status: "in_progress",
  priority: "medium",
  ownerId: "user-1",
  teamId: "team-1",
  startDate: null,
  endDate: "2026-06-01",
  progressPercentage: "42",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as unknown as Initiative;

describe("InitiativeRowDesktop", () => {
  // The row's container (InitiativeTable.tsx) is a plain div with no
  // role="grid"/"table"/"rowgroup", and the row's own children (a bare
  // button among them) aren't role="gridcell"/"columnheader" either — so an
  // orphaned role="row" fails axe's aria-required-parent/aria-required-children
  // (a11y audit 2026-09-08, /initiatives: 90 nodes x 2 rules).
  it("does not declare an orphaned ARIA row role", () => {
    render(<InitiativeRowDesktop initiative={fakeInitiative} />);
    const row = screen.getByTestId("initiative-row-desktop");
    expect(row).not.toHaveAttribute("role");
  });
});
