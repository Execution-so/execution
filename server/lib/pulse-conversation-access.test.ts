import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock auth.ts to avoid the JWT_SECRET boot guard when storage's transitive
// imports pull it in. See pattern used in pulse.stream-token.test.ts.
vi.mock("./auth", () => ({
  generateInvitationToken: vi.fn(() => "fake"),
  getInvitationExpiry: vi.fn(() => new Date(Date.now() + 86400_000)),
}));

vi.mock("../storage", () => ({
  getPulseConversation: vi.fn(),
  getStrategyRoom: vi.fn(),
}));

import { assertConversationAccess } from "./pulse-conversation-access";
import { getPulseConversation, getStrategyRoom } from "../storage";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("assertConversationAccess", () => {
  it("solo conversation: passes when conversation.userId === requester userId", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1",
      userId: "u-owner",
      workspaceId: "ws-1",
      strategyRoomId: null,
    });
    const result = await assertConversationAccess({
      userId: "u-owner",
      workspaceId: "ws-1",
      conversationId: "conv-1",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.conversation.id).toBe("conv-1");
    }
    // Solo path never consults the room helper.
    expect(getStrategyRoom).not.toHaveBeenCalled();
  });

  it("solo conversation: 403 when userId mismatch", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1",
      userId: "u-owner",
      workspaceId: "ws-1",
      strategyRoomId: null,
    });
    const result = await assertConversationAccess({
      userId: "u-other",
      workspaceId: "ws-1",
      conversationId: "conv-1",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/access|owner/i);
    }
  });

  it("room conversation: passes via room-access path for non-owner participants", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1",
      userId: "u-owner",
      workspaceId: "ws-1",
      strategyRoomId: "room-1",
    });
    (getStrategyRoom as any).mockResolvedValue({
      id: "room-1",
      workspaceId: "ws-1",
    });
    const result = await assertConversationAccess({
      userId: "u-participant", // NOT the creator
      workspaceId: "ws-1",
      conversationId: "conv-1",
    });
    expect(result.ok).toBe(true);
    expect(getStrategyRoom).toHaveBeenCalledWith("room-1");
  });
});
