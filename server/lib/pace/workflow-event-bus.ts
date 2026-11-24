import type {
  WorkflowEventBus,
  WorkflowPlannedEvent,
  StepUpdatedEvent,
  ToolEvent,
  ProposedActionEvent,
} from "./tools/types";

const RETRY_STORM_THRESHOLD = 3;

export function createWorkflowEventBus(
  write: (event: string, data: unknown) => void,
): WorkflowEventBus {
  let activeWorkflow: { workflowId: string; stepIds: Set<string> } | null = null;
  let rejectedSecondCallCount = 0;

  return {
    hasActiveWorkflow: () => activeWorkflow !== null,

    validateStepId: (stepId: string) =>
      activeWorkflow?.stepIds.has(stepId) ?? false,

    shouldAbortForRetryStorm: () => rejectedSecondCallCount >= RETRY_STORM_THRESHOLD,

    onWorkflowPlanned: (event: WorkflowPlannedEvent): boolean => {
      if (activeWorkflow !== null) {
        rejectedSecondCallCount += 1;
        return false;
      }
      activeWorkflow = {
        workflowId: event.workflowId,
        stepIds: new Set(event.steps.map((s) => s.id)),
      };
      write("workflow_planned", event);
      return true;
    },

    onStepUpdated: (event: StepUpdatedEvent) => {
      write("step_updated", event);
    },
    onToolStarted: (event: ToolEvent) => {
      write("tool_started", event);
    },
    onToolCompleted: (event: ToolEvent) => {
      write("tool_completed", event);
    },
    onProposedAction: (event: ProposedActionEvent) => {
      write("proposed_action", event);
    },
  };
}
