import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PaceWorkflowChecklist } from "./PaceWorkflowChecklist";

const sampleWorkflow = {
  goal: "Investigate drift in 2026 Annual Strategy and propose corrective actions",
  steps: [
    { id: "step-1", label: "Pull drift findings for this plan" },
    { id: "step-2", label: "Investigate top finding's KR" },
    { id: "step-3", label: "Draft corrective Slack DM" },
    { id: "step-4", label: "Propose corrective initiative" },
  ],
  statusByStepId: {
    "step-1": "completed" as const,
    "step-2": "in_progress" as const,
    "step-3": "pending" as const,
    "step-4": "pending" as const,
  },
  reasonByStepId: {},
};

describe("PaceWorkflowChecklist", () => {
  it("renders goal as SectionLabel + N step rows", () => {
    render(<PaceWorkflowChecklist workflow={sampleWorkflow} />);
    expect(screen.getByText(/Investigate drift in 2026 Annual Strategy/)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("status icon mapping per DESIGN.md §1 status palette", () => {
    render(<PaceWorkflowChecklist workflow={sampleWorkflow} />);
    expect(screen.getByLabelText(/step-1 completed/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/step-2 in progress/i)).toBeInTheDocument();
  });

  it("hitCap shows trailing iteration-cap row", () => {
    render(<PaceWorkflowChecklist workflow={sampleWorkflow} hitCap />);
    expect(screen.getByText(/iteration cap reached/i)).toBeInTheDocument();
  });

  it("failed/skipped renders reason with fg[4] token class (contrast guard)", () => {
    const wf = {
      ...sampleWorkflow,
      statusByStepId: { ...sampleWorkflow.statusByStepId, "step-2": "failed" as const },
      reasonByStepId: { "step-2": "Jira API returned 503" },
    };
    render(<PaceWorkflowChecklist workflow={wf} />);
    const reason = screen.getByText("Jira API returned 503");
    expect(reason).toBeInTheDocument();
    expect(reason.className).toMatch(/text-fg\[4\]|text-zinc-400/);
  });

  it("error state: in_progress step shows Pill tone='danger', checklist remains visible (C4)", () => {
    render(
      <PaceWorkflowChecklist
        workflow={sampleWorkflow}
        error={{ message: "Anthropic API error", stepId: "step-2" }}
      />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4); // still visible
    expect(screen.getByText(/anthropic api error/i)).toBeInTheDocument();
  });

  it("D2 in-progress step renders animated left-edge progress bar", () => {
    render(<PaceWorkflowChecklist workflow={sampleWorkflow} />);
    const activeStep = screen.getByLabelText(/step-2 in progress/i).closest("li");
    expect(activeStep?.querySelector(".progress-bar")).toBeInTheDocument();
  });

  it("D4 live region announces only completed/failed/skipped (not in_progress)", () => {
    const { rerender } = render(<PaceWorkflowChecklist workflow={sampleWorkflow} />);
    const liveRegion = screen.getByRole("status", { hidden: true });
    expect(liveRegion.textContent).toMatch(/Step 1 of 4 completed/);

    // step-2 transitions to in_progress: live region should NOT update with that
    rerender(<PaceWorkflowChecklist workflow={sampleWorkflow} />);
    expect(liveRegion.textContent).not.toMatch(/in progress/i);
  });

  it("D4 prefersReducedMotion disables animation classes", () => {
    render(<PaceWorkflowChecklist workflow={sampleWorkflow} prefersReducedMotion />);
    const activeStep = screen.getByLabelText(/step-2 in progress/i).closest("li");
    expect(activeStep?.className).not.toMatch(/animate-pulse|transition/);
  });

  it("D4 final completion pulse appears on done status (not on hitCap)", () => {
    const completedWorkflow = {
      ...sampleWorkflow,
      statusByStepId: {
        "step-1": "completed" as const,
        "step-2": "completed" as const,
        "step-3": "completed" as const,
        "step-4": "completed" as const,
      },
    };
    const { container } = render(
      <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
    );
    expect(container.querySelector(".final-pulse")).toBeInTheDocument();
  });

  it("D4 fg[4] reason text class, NOT fg.muted (prior learning regression guard)", () => {
    const wf = {
      ...sampleWorkflow,
      statusByStepId: { ...sampleWorkflow.statusByStepId, "step-2": "skipped" as const },
      reasonByStepId: { "step-2": "Not applicable for this plan" },
    };
    render(<PaceWorkflowChecklist workflow={wf} />);
    const reason = screen.getByText("Not applicable for this plan");
    expect(reason.className).not.toMatch(/text-fg\.muted|fg-muted/);
  });

  // Bug E fix (2026-05-17 PM live test): the workflow checklist was
  // permanently eating viewport real estate post-completion. Auto-collapse
  // on done + click-to-expand restores response area visibility.
  describe("Bug E: auto-collapse on done", () => {
    const completedWorkflow = {
      ...sampleWorkflow,
      statusByStepId: {
        "step-1": "completed" as const,
        "step-2": "completed" as const,
        "step-3": "completed" as const,
        "step-4": "completed" as const,
      },
    };

    it("during streaming, renders full checklist (no auto-collapse)", () => {
      render(
        <PaceWorkflowChecklist workflow={sampleWorkflow} workflowStatus="streaming" />,
      );
      expect(screen.getAllByRole("listitem")).toHaveLength(4);
      expect(screen.queryByTestId("pace-workflow-checklist-show-details")).not.toBeInTheDocument();
    });

    it("on workflowStatus=done, auto-collapses to single-line summary with Show details", () => {
      render(
        <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
      );
      // Full list is gone
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);
      // Single-line summary present
      expect(screen.getByText(/Workflow complete · 4 of 4 steps/)).toBeInTheDocument();
      expect(screen.getByTestId("pace-workflow-checklist-show-details")).toBeInTheDocument();
    });

    it("clicking Show details expands back to full checklist with Hide details button", () => {
      render(
        <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
      );
      const showBtn = screen.getByTestId("pace-workflow-checklist-show-details");
      fireEvent.click(showBtn);
      // Now expanded
      expect(screen.getAllByRole("listitem")).toHaveLength(4);
      expect(screen.getByTestId("pace-workflow-checklist-hide-details")).toBeInTheDocument();
      // Show details button gone (we're expanded now)
      expect(screen.queryByTestId("pace-workflow-checklist-show-details")).not.toBeInTheDocument();
    });

    it("clicking Hide details re-collapses to summary", () => {
      render(
        <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
      );
      fireEvent.click(screen.getByTestId("pace-workflow-checklist-show-details"));
      fireEvent.click(screen.getByTestId("pace-workflow-checklist-hide-details"));
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);
      expect(screen.getByTestId("pace-workflow-checklist-show-details")).toBeInTheDocument();
    });

    it("once user re-expands, auto-collapse won't fire again on the same workflow (single-edge gated)", () => {
      const { rerender } = render(
        <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
      );
      // Auto-collapsed initially → click to expand
      fireEvent.click(screen.getByTestId("pace-workflow-checklist-show-details"));
      // Re-render with same workflow + same status — should stay expanded
      rerender(
        <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
      );
      expect(screen.getAllByRole("listitem")).toHaveLength(4);
    });

    it("a new workflow (new goal) resets expanded state for the next turn", () => {
      const { rerender } = render(
        <PaceWorkflowChecklist workflow={completedWorkflow} workflowStatus="done" />,
      );
      // Initially collapsed for this completed workflow
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);

      // New workflow begins (different goal)
      const newWorkflow = {
        ...sampleWorkflow,
        goal: "A completely different goal for a new turn",
      };
      rerender(<PaceWorkflowChecklist workflow={newWorkflow} workflowStatus="streaming" />);
      // Expanded again (streaming view shows full list)
      expect(screen.getAllByRole("listitem")).toHaveLength(4);
    });
  });
});
