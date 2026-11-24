import { it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DraftHeader } from "./DraftHeader";

it("shows the team chip for team-scoped drafts", () => {
  render(
    <DraftHeader
      objectiveCount={2}
      keyResultCount={4}
      initiativeCount={1}
      timePeriodStart="2026-06-01"
      timePeriodEnd="2027-06-01"
      elapsedSeconds={5}
      teamName="Product"
    />,
  );
  expect(screen.getByText(/Product · you're lead/)).toBeInTheDocument();
});

it("omits the team chip when no team", () => {
  render(
    <DraftHeader
      objectiveCount={2}
      keyResultCount={4}
      initiativeCount={1}
      timePeriodStart="2026-06-01"
      timePeriodEnd="2027-06-01"
      elapsedSeconds={5}
    />,
  );
  expect(screen.queryByText(/you're lead/)).not.toBeInTheDocument();
});

it("subhead drops initiatives entirely when initiativeCount is 0 (new drafts)", () => {
  render(
    <DraftHeader
      objectiveCount={4}
      keyResultCount={12}
      initiativeCount={0}
      timePeriodStart="2026-06-01"
      timePeriodEnd="2027-06-01"
      elapsedSeconds={5}
    />,
  );
  expect(screen.getByText(/4 objectives and 12 key results/i)).toBeInTheDocument();
  expect(screen.queryByText(/initiatives/i)).not.toBeInTheDocument();
});

it("subhead keeps the initiatives clause when initiativeCount > 0 (legacy drafts)", () => {
  render(
    <DraftHeader
      objectiveCount={4}
      keyResultCount={12}
      initiativeCount={8}
      timePeriodStart="2026-06-01"
      timePeriodEnd="2027-06-01"
      elapsedSeconds={5}
    />,
  );
  expect(screen.getByText(/12 key results, and 8 initiatives/i)).toBeInTheDocument();
});

// protects=the period chip names the length the plan has. fails_when=a three month draft is
// still stamped "12 months".
it.each([
  ["2026-11-30", "2027-02-28", "3 months · 2026 → 2027"],
  ["2026-06-01", "2026-09-01", "3 months · 2026"],
  ["2026-06-01", "2027-06-01", "12 months · 2026 → 2027"],
])("period chip for %s to %s reads %s", (start, end, label) => {
  render(
    <DraftHeader
      objectiveCount={2}
      keyResultCount={6}
      initiativeCount={0}
      timePeriodStart={start}
      timePeriodEnd={end}
      elapsedSeconds={5}
    />,
  );
  expect(screen.getByTestId("period-chip")).toHaveTextContent(label);
});
