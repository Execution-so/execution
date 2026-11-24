import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { InitiativeTable } from "./InitiativeTable";
import { driftByInitiative } from "./initiative-summary";
import type { Initiative } from "@/hooks/use-api";
import type { DriftFinding } from "@/hooks/use-drift-radar";

// The desktop row reads the density preference through AuthContext; fix it, as its own test does.
vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 2, rowPadY: 8, cardPad: 12, cardStackGap: 12 }),
}));

const initiative = (id: string, title: string) =>
  ({ id, workspaceId: "ws-1", title, description: null, status: "in_progress", teamId: null, endDate: null, progressPercentage: "40" }) as unknown as Initiative;

const finding = (id: string, initiativeId: string, status: DriftFinding["status"], claim: string): DriftFinding => ({
  id,
  workspaceId: "ws-1",
  initiativeId,
  objectiveId: null,
  signalType: "composite",
  driftScore: "70.00",
  severity: "high",
  signalBreakdown: { goal: 0, execution: 0, momentum: 0, ownerEngagement: 0, focus: null },
  signalAgreementCount: 1,
  claim,
  evidence: [],
  suggestedAction: null,
  status,
  snoozedUntil: null,
  periodStart: "2026-05-01",
  periodEnd: "2026-05-08",
  computedAt: "2026-05-08T00:00:00.000Z",
  createdAt: "2026-05-08T00:00:00.000Z",
  updatedAt: "2026-05-08T00:00:00.000Z",
});

const WHY = "Its linked Key Results have stale or missing check-ins.";

function renderTable() {
  render(
    <InitiativeTable
      initiatives={[initiative("drifting", "Launch the partner portal"), initiative("steady", "Refresh the pricing page")]}
      teamById={new Map()}
      drifts={driftByInitiative([
        finding("f-open", "drifting", "new", WHY),
        // A resolved finding is no reason to read "Drifting".
        finding("f-done", "steady", "resolved", "A claim that no longer holds."),
      ])}
      onRowClick={() => {}}
    />,
  );
  // jsdom applies no breakpoint, so the desktop rows and the mobile cards are both in the tree.
  return {
    rows: screen.getAllByTestId("initiative-row-desktop"),
    cards: screen.getAllByTestId("initiative-card-mobile"),
  };
}

// protects=a drifting row on the Initiatives list says why, from the findings the page already loaded;
// fails_when=the row or the card shows the Drifting pill with no reason, or gives one for a finding that is resolved.
describe("InitiativeTable, drifting rows", () => {
  it.each(["rows", "cards"] as const)("%s: the drifting one gives its finding's claim as the reason", (kind) => {
    const [drifting] = renderTable()[kind];
    const reason = within(drifting).getByTestId("initiative-drift-reason");
    // The whole claim is in the title too: the visible line is cut to one line.
    expect(within(reason).getByText(WHY)).toHaveAttribute("title", WHY);
  });

  it.each(["rows", "cards"] as const)("%s: one that is not drifting has no reason line", (kind) => {
    const [, steady] = renderTable()[kind];
    expect(within(steady).getByText("Refresh the pricing page")).toBeInTheDocument();
    expect(within(steady).queryByTestId("initiative-drift-reason")).toBeNull();
  });
});
