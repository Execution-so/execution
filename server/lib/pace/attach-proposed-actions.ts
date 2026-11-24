/** Card-bridge tail (a): decide whether a proposed agent action belongs to an
 *  assistant message. An explicit messageId link is EXACT — it attaches only to
 *  its linked message (never via the timestamp window, so an explicitly-linked
 *  action can't also match a neighbour). Legacy/null-messageId rows fall back to
 *  the timestamp window: proposed from 2s before to 30s after the message.
 *
 *  NOTE (page-scoping): the history endpoints load all conversation actions but
 *  paginate messages, so an action whose linked message is on a not-yet-loaded
 *  page simply attaches to nothing on the current page (no crash, no mis-attach).
 *  Fine for the use case — a still-pending proposal is on the latest page.
 *  NOTE (dedup): the null/window fallback is a per-message filter with no dedup;
 *  a legacy null-messageId action inside two messages' windows can attach to both
 *  (pre-existing behavior, unchanged). messageId-linked rows are never ambiguous. */
export function actionBelongsToMessage(
  action: { messageId?: string | null; proposedAt: Date | string },
  message: { id: string; createdAt: Date | string },
): boolean {
  if (action.messageId != null) return action.messageId === message.id;
  const actionTime = action.proposedAt instanceof Date ? action.proposedAt : new Date(action.proposedAt);
  const msgTime = message.createdAt instanceof Date ? message.createdAt : new Date(message.createdAt);
  const diff = actionTime.getTime() - msgTime.getTime();
  return diff >= -2000 && diff <= 30000;
}
