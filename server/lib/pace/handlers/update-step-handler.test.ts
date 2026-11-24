import { describe, it, expect, vi } from "vitest";

vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(() => "fake"),
  getInvitationExpiry: vi.fn(() => new Date(Date.now() + 86400_000)),
}));

import { handleUpdateStep } from "./update-step-handler";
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

const seedBus = () => {
  const write = vi.fn();
  const bus = createWorkflowEventBus(write);
  bus.onWorkflowPlanned({
    workflowId: "wf-1",
    goal: "Investigate drift in plan X for the team",
    steps: [
      { id: "step-1", label: "Pull drift findings" },
      { id: "step-2", label: "Investigate top KR" },
    ],
  });
  return { bus, write };
};

describe("handleUpdateStep", () => {
  it("happy path: known stepId + valid status returns acknowledged:true and emits", async () => {
    const { bus, write } = seedBus();
    const result = await handleUpdateStep({ stepId: "step-1", status: "completed" }, baseCtx(bus));
    expect(result.acknowledged).toBe(true);
    expect(write).toHaveBeenCalledWith("step_updated", { stepId: "step-1", status: "completed" });
  });

  it("reason required for failed/skipped statuses", async () => {
    const { bus } = seedBus();
    const ctx = baseCtx(bus);
    await expect(handleUpdateStep({ stepId: "step-1", status: "failed" }, ctx))
      .rejects.toThrow(/reason/i);
    await expect(handleUpdateStep({ stepId: "step-1", status: "skipped" }, ctx))
      .rejects.toThrow(/reason/i);
    const result = await handleUpdateStep(
      { stepId: "step-1", status: "failed", reason: "tool returned 500" },
      ctx,
    );
    expect(result.acknowledged).toBe(true);
  });

  it("no active workflow → acknowledged:false + no emit", async () => {
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    const result = await handleUpdateStep({ stepId: "step-1", status: "in_progress" }, baseCtx(bus));
    expect(result.acknowledged).toBe(false);
    expect(result.reason).toMatch(/no active workflow/i);
    expect(write).not.toHaveBeenCalledWith("step_updated", expect.anything());
  });

  it("unknown stepId → acknowledged:false + no emit (does NOT throw)", async () => {
    const { bus, write } = seedBus();
    const writesBefore = write.mock.calls.length;
    const result = await handleUpdateStep({ stepId: "step-99", status: "completed" }, baseCtx(bus));
    expect(result.acknowledged).toBe(false);
    expect(result.reason).toMatch(/unknown stepId/i);
    expect(write.mock.calls.length).toBe(writesBefore);
  });

  it("schema rejects unknown status values", async () => {
    const { bus } = seedBus();
    const ctx = baseCtx(bus);
    await expect(handleUpdateStep({ stepId: "step-1", status: "frobnicated" }, ctx))
      .rejects.toThrow(/invalid|enum/i);
  });

  it("eng A1: bus.validateStepId is consulted (mocked bus pattern)", async () => {
    const onStepUpdated = vi.fn();
    const validateStepId = vi.fn((id: string) => id === "step-1");
    const ctx = baseCtx({
      hasActiveWorkflow: () => true,
      validateStepId,
      shouldAbortForRetryStorm: () => false,
      onWorkflowPlanned: () => true,
      onStepUpdated,
      onToolStarted: vi.fn(),
      onToolCompleted: vi.fn(),
      onProposedAction: vi.fn(),
    });
    const ok = await handleUpdateStep({ stepId: "step-1", status: "completed" }, ctx);
    expect(ok.acknowledged).toBe(true);
    expect(validateStepId).toHaveBeenCalledWith("step-1");
    expect(onStepUpdated).toHaveBeenCalledTimes(1);
    const bad = await handleUpdateStep({ stepId: "step-9", status: "completed" }, ctx);
    expect(bad.acknowledged).toBe(false);
    expect(onStepUpdated).toHaveBeenCalledTimes(1);  // not called again
  });
});
