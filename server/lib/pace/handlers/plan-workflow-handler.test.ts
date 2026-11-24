import { describe, it, expect, vi } from "vitest";

// Block JWT_SECRET boot guard cascade
vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(() => "fake-token"),
  getInvitationExpiry: vi.fn(() => new Date(Date.now() + 86400_000)),
}));

import { handlePlanWorkflow } from "./plan-workflow-handler";
import { createWorkflowEventBus } from "../workflow-event-bus";
import type { ToolContext } from "../tools/types";

const baseCtx = (events?: ToolContext["events"]): ToolContext => ({
  workspaceId: "ws-1",
  userId: "u-1",
  userRole: "owner",
  conversationId: "conv-1",
  auditActor: { userId: "u-1" },
  events,
});

const validInput = {
  goal: "Investigate drift in 2026 Annual Strategy and propose corrective actions",
  steps: [
    { id: "step-1", label: "Pull drift findings for this plan" },
    { id: "step-2", label: "Investigate top finding's KR" },
    { id: "step-3", label: "Investigate second finding's KR" },
    { id: "step-4", label: "Draft corrective Slack DM" },
  ],
};

describe("handlePlanWorkflow", () => {
  it("happy path returns workflowId + sets bus state + emits workflow_planned", async () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    const result = await handlePlanWorkflow(validInput, baseCtx(bus));
    expect(result.acknowledged).toBe(true);
    expect(result.stepCount).toBe(4);
    expect(result.workflowId).toMatch(/^wf-/);
    expect(bus.hasActiveWorkflow()).toBe(true);
    expect(bus.validateStepId("step-1")).toBe(true);
    expect(write).toHaveBeenCalledWith("workflow_planned", expect.objectContaining({
      goal: validInput.goal,
      steps: validInput.steps,
    }));
  });

  it("schema rejects 0-step / 7-step / duplicate stepIds / label out of range", async () => {
    const bus = createWorkflowEventBus(vi.fn());
    const ctx = baseCtx(bus);

    await expect(handlePlanWorkflow({ goal: "x".repeat(20), steps: [] }, ctx)).rejects.toThrow(/at least/i);

    const sevenSteps = Array.from({ length: 7 }, (_, i) => ({
      id: `step-${i + 1}`,
      label: `Step ${i + 1} label`,
    }));
    await expect(handlePlanWorkflow({ goal: "x".repeat(20), steps: sevenSteps }, ctx))
      .rejects.toThrow(/at most|maximum/i);

    const dupSteps = [
      { id: "step-1", label: "Step one label" },
      { id: "step-1", label: "Step two label" },
    ];
    await expect(handlePlanWorkflow({ goal: "x".repeat(20), steps: dupSteps }, ctx))
      .rejects.toThrow(/duplicate|unique/i);

    await expect(handlePlanWorkflow({ goal: "x".repeat(20), steps: [{ id: "step-1", label: "x" }, { id: "step-2", label: "y" }] }, ctx))
      .rejects.toThrow(/length|short/i);
  });

  it("emits onWorkflowPlanned when ctx.events defined", async () => {
    const onWorkflowPlanned = vi.fn(() => true);
    const ctx = baseCtx({
      hasActiveWorkflow: () => false,
      validateStepId: () => false,
      shouldAbortForRetryStorm: () => false,
      onWorkflowPlanned,
      onStepUpdated: vi.fn(),
      onToolStarted: vi.fn(),
      onToolCompleted: vi.fn(),
      onProposedAction: vi.fn(),
    });
    await handlePlanWorkflow(validInput, ctx);
    expect(onWorkflowPlanned).toHaveBeenCalledTimes(1);
    expect(onWorkflowPlanned).toHaveBeenCalledWith(expect.objectContaining({
      goal: validInput.goal,
      steps: validInput.steps,
    }));
  });

  it("codex X7: returns acknowledged:false when ctx.events is undefined (non-streaming /chat path)", async () => {
    const ctx = baseCtx(undefined);
    const result = await handlePlanWorkflow(validInput, ctx);
    expect(result.acknowledged).toBe(false);
    expect(result.reason).toMatch(/streaming not enabled/i);
  });

  it("eng A4: second plan_workflow call returns acknowledged:false, no second emit", async () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    const ctx = baseCtx(bus);
    const first = await handlePlanWorkflow(validInput, ctx);
    expect(first.acknowledged).toBe(true);
    const second = await handlePlanWorkflow(validInput, ctx);
    expect(second.acknowledged).toBe(false);
    expect(second.reason).toMatch(/already active/i);
    expect(write.mock.calls.filter(([ev]) => ev === "workflow_planned")).toHaveLength(1);
  });

  it("codex X19: 4th call triggers retry storm flag on bus", async () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    const ctx = baseCtx(bus);
    await handlePlanWorkflow(validInput, ctx);  // accepted
    await handlePlanWorkflow(validInput, ctx);  // rejected #1
    await handlePlanWorkflow(validInput, ctx);  // rejected #2
    await handlePlanWorkflow(validInput, ctx);  // rejected #3 -> triggers storm
    expect(bus.shouldAbortForRetryStorm()).toBe(true);
  });
});
