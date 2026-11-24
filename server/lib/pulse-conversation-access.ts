/**
 * Pulse conversation access helper (codex X4 — room-aware ownership).
 *
 * Solo conversations require `userId` match (creator-only).
 * Room-linked conversations require workspace-membership-driven room access:
 * any workspace member can read the conversation tied to a strategy room in
 * their workspace, matching the read pattern in `server/routes/strategy-rooms.ts`
 * (room.workspaceId === req.workspaceId — workspace membership is enforced
 * upstream by the route's auth/workspace middleware).
 *
 * This file is the single chokepoint the Pace streaming endpoints call to
 * decide whether `req.user` is allowed to act on `conversationId`.
 */
import { getPulseConversation, getStrategyRoom } from "../storage";

export interface ConversationAccessRequest {
  userId: string;
  workspaceId: string;
  conversationId: string;
}

export interface ConversationAccessShape {
  id: string;
  userId: string;
  workspaceId: string;
  strategyRoomId: string | null;
}

export type ConversationAccessResult =
  | { ok: true; conversation: ConversationAccessShape }
  | { ok: false; reason: string };

export async function assertConversationAccess(
  req: ConversationAccessRequest,
): Promise<ConversationAccessResult> {
  const conversation = (await getPulseConversation(
    req.conversationId,
  )) as ConversationAccessShape | null;

  if (!conversation) {
    return { ok: false, reason: "conversation not found" };
  }

  if (conversation.workspaceId !== req.workspaceId) {
    return { ok: false, reason: "workspace mismatch" };
  }

  // Room-linked conversation: workspace-membership-driven (codex X4).
  // Pattern matches `server/routes/strategy-rooms.ts` GET /:roomId — workspace
  // membership is asserted by upstream auth middleware; this helper only needs
  // to confirm the room exists in the same workspace as the request.
  if (conversation.strategyRoomId) {
    const room = await getStrategyRoom(conversation.strategyRoomId);
    if (!room) {
      return { ok: false, reason: "strategy room not found" };
    }
    if (room.workspaceId !== req.workspaceId) {
      return { ok: false, reason: "no access to strategy room" };
    }
    return { ok: true, conversation };
  }

  // Solo conversation: creator-only.
  if (conversation.userId !== req.userId) {
    return { ok: false, reason: "not the conversation owner" };
  }

  return { ok: true, conversation };
}
