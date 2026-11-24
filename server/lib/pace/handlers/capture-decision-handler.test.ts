import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  createStrategicDecision: vi.fn(async (data: any) => ({
    id: "dec_1",
    ...data,
  })),
}));

import { performCaptureDecision } from "./capture-decision-handler";
import * as storage from "../../../storage";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "owner",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
};

describe("performCaptureDecision", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("captures a decision with title only (defaults applied)", async () => {
    const result = await performCaptureDecision(
      { title: "Drop the Asia expansion in Q3" },
      baseCtx,
    );

    expect(result.decisionId).toBe("dec_1");
    expect(result.summary).toContain("Drop the Asia expansion in Q3");

    expect(storage.createStrategicDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws_1",
        title: "Drop the Asia expansion in Q3",
        decidedByUserId: "u_1",
        status: "accepted",
        impact: "medium",
        roomId: null,
        planId: null,
      }),
    );
    const call = (storage.createStrategicDecision as any).mock.calls[0][0];
    expect(call.context).toMatchObject({
      capturedFrom: "pace_chat",
      conversationId: "c_1",
    });
  });

  it("honors explicit description, rationale, status, impact", async () => {
    await performCaptureDecision(
      {
        title: "Ship before Stripe migration",
        description: "Beta launches on schedule.",
        rationale: "Stripe migration risk would push GA into Q4.",
        status: "accepted",
        impact: "high",
      },
      baseCtx,
    );

    expect(storage.createStrategicDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Ship before Stripe migration",
        description: "Beta launches on schedule.",
        rationale: "Stripe migration risk would push GA into Q4.",
        status: "accepted",
        impact: "high",
      }),
    );
  });

  it("uses strategy_room source + roomId when ctx.roomId is supplied", async () => {
    await performCaptureDecision(
      { title: "Pricing simplified to two tiers" },
      { ...baseCtx, roomId: "room_42" },
    );

    const call = (storage.createStrategicDecision as any).mock.calls[0][0];
    expect(call.roomId).toBe("room_42");
    expect(call.context).toMatchObject({
      capturedFrom: "strategy_room",
      conversationId: "c_1",
    });
  });

  it("propagates storage errors", async () => {
    (storage.createStrategicDecision as any).mockRejectedValueOnce(new Error("db down"));
    await expect(
      performCaptureDecision({ title: "Anything" }, baseCtx),
    ).rejects.toThrow(/db down/);
  });
});
