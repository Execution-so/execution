import { describe, it, expect, vi } from "vitest";
import { createWorkflowEventBus } from "./workflow-event-bus";
import type { WorkflowPlannedEvent } from "./tools/types";

const samplePlan: WorkflowPlannedEvent = {
  workflowId: "wf-test-1",
  goal: "Investigate drift in plan X",
  steps: [
    { id: "step-1", label: "Pull drift findings" },
    { id: "step-2", label: "Investigate top finding's KR" },
  ],
};

describe("createWorkflowEventBus", () => {
  it("starts with no active workflow", () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    expect(bus.hasActiveWorkflow()).toBe(false);
    expect(bus.validateStepId("step-1")).toBe(false);
    expect(bus.shouldAbortForRetryStorm()).toBe(false);
  });

  it("onWorkflowPlanned sets activeWorkflow and emits", () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    const ok = bus.onWorkflowPlanned(samplePlan);
    expect(ok).toBe(true);
    expect(bus.hasActiveWorkflow()).toBe(true);
    expect(bus.validateStepId("step-1")).toBe(true);
    expect(bus.validateStepId("step-2")).toBe(true);
    expect(bus.validateStepId("step-99")).toBe(false);
    expect(write).toHaveBeenCalledWith("workflow_planned", samplePlan);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("second onWorkflowPlanned returns false, does not mutate, does not emit", () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    expect(bus.onWorkflowPlanned(samplePlan)).toBe(true);
    const secondPlan = { ...samplePlan, workflowId: "wf-test-2", goal: "different goal" };
    const ok = bus.onWorkflowPlanned(secondPlan);
    expect(ok).toBe(false);
    expect(write.mock.calls.filter(([ev]) => ev === "workflow_planned")).toHaveLength(1);
    expect(bus.validateStepId("step-1")).toBe(true);
  });

  it("shouldAbortForRetryStorm returns true after 3 rejected onWorkflowPlanned calls", () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    expect(bus.onWorkflowPlanned(samplePlan)).toBe(true);
    expect(bus.shouldAbortForRetryStorm()).toBe(false);
    expect(bus.onWorkflowPlanned(samplePlan)).toBe(false);
    expect(bus.shouldAbortForRetryStorm()).toBe(false);
    expect(bus.onWorkflowPlanned(samplePlan)).toBe(false);
    expect(bus.shouldAbortForRetryStorm()).toBe(false);
    expect(bus.onWorkflowPlanned(samplePlan)).toBe(false);
    expect(bus.shouldAbortForRetryStorm()).toBe(true);
  });

  it("state is per-bus-instance (concurrency isolation)", () => {
    const writeA = vi.fn();
    const writeB = vi.fn();
    const busA = createWorkflowEventBus(writeA);
    const busB = createWorkflowEventBus(writeB);
    busA.onWorkflowPlanned(samplePlan);
    expect(busA.hasActiveWorkflow()).toBe(true);
    expect(busB.hasActiveWorkflow()).toBe(false);
    expect(busB.validateStepId("step-1")).toBe(false);
  });

  it("onStepUpdated / onToolStarted / onToolCompleted / onProposedAction write events", () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    bus.onWorkflowPlanned(samplePlan);
    bus.onStepUpdated({ stepId: "step-1", status: "in_progress" });
    bus.onToolStarted({ name: "get_drift_findings", toolUseId: "tu_1" });
    bus.onToolCompleted({ name: "get_drift_findings", toolUseId: "tu_1", durationMs: 42, ok: true });
    bus.onProposedAction({ agentActionId: "aa_1", summary: "Slack DM to KR owner", kind: "slack_send_dm" });
    expect(write).toHaveBeenCalledWith("step_updated", { stepId: "step-1", status: "in_progress" });
    expect(write).toHaveBeenCalledWith("tool_started", { name: "get_drift_findings", toolUseId: "tu_1" });
    expect(write).toHaveBeenCalledWith("tool_completed", { name: "get_drift_findings", toolUseId: "tu_1", durationMs: 42, ok: true });
    expect(write).toHaveBeenCalledWith("proposed_action", { agentActionId: "aa_1", summary: "Slack DM to KR owner", kind: "slack_send_dm" });
  });
});
