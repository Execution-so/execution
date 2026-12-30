import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OnboardingSuccess } from "./OnboardingSuccess";
import type { OnboardingDraftSummary } from "@shared/onboarding";

function makeDraft(objectiveCount: number, krsPerObjective = 3, initCount = 8): OnboardingDraftSummary {
  return {
    planId: "plan-1",
    planName: "12-Month Strategy",
    timePeriodStart: "2026-05-10",
    timePeriodEnd: "2027-05-10",
    createdAt: "2026-05-10T12:00:00Z",
    focusArea: "Retention",
    insight: "Lead with retention.",
    objectives: Array.from({ length: objectiveCount }, (_, i) => ({
      id: `o${i + 1}`,
      title: `Obj ${i + 1}`,
      description: `Why obj ${i + 1}`,
      orderIndex: i,
      keyResults: Array.from({ length: krsPerObjective }, (_, j) => ({
        id: `kr${i}-${j}`,
        title: `KR ${i + 1}.${j + 1}`,
        target: "100",
        baseline: "0",
        baselineFrom: null,
        unit: "%",
        orderIndex: j,
      })),
    })),
    initiatives: Array.from({ length: initCount }, (_, i) => ({
      id: `i${i + 1}`,
      title: `Init ${i + 1}`,
      linkedObjectiveTitle: `Obj 1`,
    })),
    teamScope: null,
  };
}

const baseProps = {
  elapsedSeconds: 47,
  isFallback: false,
  isCommitting: false,
  isDiscarding: false,
  onCommit: vi.fn(),
  onDiscard: vi.fn(),
  onRefine: vi.fn(),
};

describe("OnboardingSuccess — count-aware grid", () => {
  // On a 393px phone a 252px column floor made four cards render two-up at 540px,
  // so iOS zoomed the whole draft screen out and the Save button sat off screen.
  it("stacks the objective grid to one column below md and keeps no inline column template", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(4)} />);
    const grid = screen.getAllByTestId("objective-draft-card")[0].parentElement as HTMLElement;
    expect(grid.style.gridTemplateColumns).toBe("");
    expect(grid).toHaveClass("grid", "grid-cols-1");
    expect(grid.className).toContain("md:[grid-template-columns:repeat(2,minmax(252px,1fr))]");
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3)} />);
    const grid3 = screen.getAllByTestId("objective-draft-card")[4].parentElement as HTMLElement;
    expect(grid3.className).toContain("md:[grid-template-columns:repeat(auto-fit,minmax(252px,1fr))]");
  });

  it("renders 4-objective grid (sweet spot)", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(4)} />);
    expect(screen.getAllByTestId("objective-draft-card")).toHaveLength(4);
    expect(screen.queryByTestId("stretch-objective")).not.toBeInTheDocument();
  });

  it("tells the user the draft is editable later from Plans (design partner #8)", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3)} />);
    expect(screen.getByTestId("draft-editable-hint")).toHaveTextContent(/edit Objectives and Key Results later in Plans/i);
  });

  it("renders 3 objectives in a row", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3)} />);
    expect(screen.getAllByTestId("objective-draft-card")).toHaveLength(3);
    expect(screen.queryByTestId("stretch-objective")).not.toBeInTheDocument();
  });

  it("renders 5th objective beneath as stretch", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(5)} />);
    const cards = screen.getAllByTestId("objective-draft-card");
    expect(cards).toHaveLength(5);
    expect(screen.getByTestId("stretch-objective")).toBeInTheDocument();
    // Adapted: em dash swapped for a comma (Task 10 kit rule: no em/en dashes authored anywhere).
    expect(screen.getByText(/PACE ALSO ADDED, STRETCH/i)).toBeInTheDocument();
  });

  it("subhead counts derive from data (legacy draft with initiatives keeps the full form)", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(4, 3, 8)} />);
    // 4 objectives × 3 KRs each = 12 KRs
    expect(screen.getByText(/4 objectives, 12 key results, and 8 initiatives/i)).toBeInTheDocument();
    expect(screen.getByText("Initiatives")).toBeInTheDocument(); // footer stat label
  });

  it("period chip renders rolling 12-month range", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(4)} />);
    expect(screen.getByTestId("period-chip")).toHaveTextContent(/12 months · 2026 → 2027/i);
  });

  it("Discard button opens confirm modal", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(4)} />);
    fireEvent.click(screen.getByTestId("footer-discard"));
    expect(screen.getByText(/Discard this draft\?/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Discard$/i })).toBeInTheDocument();
  });

  it("Confirm-discard fires onDiscard", () => {
    const onDiscard = vi.fn();
    render(<OnboardingSuccess {...baseProps} onDiscard={onDiscard} draft={makeDraft(4)} />);
    fireEvent.click(screen.getByTestId("footer-discard"));
    fireEvent.click(screen.getByRole("button", { name: /^Discard$/i }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("Save button fires onCommit", () => {
    const onCommit = vi.fn();
    render(<OnboardingSuccess {...baseProps} onCommit={onCommit} draft={makeDraft(4)} />);
    fireEvent.click(screen.getByTestId("footer-commit"));
    expect(onCommit).toHaveBeenCalledOnce();
  });
});

describe("OnboardingSuccess, the no baseline note", () => {
  const unmeasured = (draft: OnboardingDraftSummary, n: number) => {
    draft.objectives.flatMap((o) => o.keyResults).slice(0, n).forEach((k) => (k.baseline = null));
    return draft;
  };

  it("counts the Key Results with no baseline yet when only some have one", () => {
    render(<OnboardingSuccess {...baseProps} draft={unmeasured(makeDraft(3, 1, 0), 2)} />);
    expect(screen.getByTestId("draft-baseline-note")).toHaveTextContent(
      "2 Key Results have no baseline yet. I only fill in a starting number I read from a connected tool or one you told me. Your first check-in on each one sets it.",
    );
  });

  it("says Key Result in the singular for one", () => {
    render(<OnboardingSuccess {...baseProps} draft={unmeasured(makeDraft(3, 1, 0), 1)} />);
    expect(screen.getByTestId("draft-baseline-note")).toHaveTextContent(/^1 Key Result has no baseline yet\./);
  });

  it("says it is normal when none has a baseline", () => {
    render(<OnboardingSuccess {...baseProps} draft={unmeasured(makeDraft(3, 1, 0), 3)} />);
    expect(screen.getByTestId("draft-baseline-note")).toHaveTextContent(
      "None of these Key Results has a baseline yet, which is normal before you start tracking them. Your first check-in on each one sets where it starts.",
    );
  });

  it("shows no note when every Key Result has a baseline", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3, 1, 0)} />);
    expect(screen.queryByTestId("draft-baseline-note")).not.toBeInTheDocument();
  });
});

describe("OnboardingSuccess — degraded state (isFallback)", () => {
  it("renders DegradedDraftState when isFallback is true", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3)} isFallback={true} />);
    // Adapted: the headline now carries a nested <em>trouble</em> accent word (spec
    // 6.1); getByText's direct-text-node matcher misses it, so query by accessible
    // heading name instead (which aggregates nested text).
    expect(
      screen.getByRole("heading", { name: /Pace had trouble drafting your strategy/i }),
    ).toBeInTheDocument();
    expect(screen.queryAllByTestId("objective-draft-card")).toHaveLength(0);
  });
});

describe("OnboardingSuccess — initiative-free drafts (4-step frame)", () => {
  it("renders no initiative copy anywhere when the draft has zero initiatives", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(4, 3, 0)} />);
    // Subhead: "and" form, no initiatives clause.
    expect(screen.getByText(/4 objectives and 12 key results/i)).toBeInTheDocument();
    // Footer stats: no "Initiatives" entry. Card meta: no "· N init".
    // One sweep catches subhead + footer + cards:
    expect(screen.queryByText(/initiatives/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/· 0 init/i)).not.toBeInTheDocument();
  });

  it("discard-modal copy drops the initiatives clause at zero", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3, 3, 0)} />);
    fireEvent.click(screen.getByTestId("footer-discard"));
    expect(
      screen.getByText(/Pace will delete the 3 objectives, 9 key results\. Your conversation stays/i),
    ).toBeInTheDocument();
  });

  it("discard-modal copy keeps the initiatives clause for legacy drafts", () => {
    render(<OnboardingSuccess {...baseProps} draft={makeDraft(3, 3, 5)} />);
    fireEvent.click(screen.getByTestId("footer-discard"));
    expect(
      screen.getByText(/9 key results, and 5 initiatives\. Your conversation stays/i),
    ).toBeInTheDocument();
  });
});
