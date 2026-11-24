/**
 * Where an entity reference (a notification's related entity, or an
 * activity-feed row's entity) navigates to.
 *
 * Key results and decisions have no page of their own - they live on their
 * plan's detail page - so those two kinds need a plan id too. Neither the
 * `notifications` row nor a `strategyEvents` row for a key result carries
 * one, so pass it only when the caller happens to have it (a decision's
 * activity payload does); otherwise the row correctly stays a dead end.
 */
export function hrefForEntity(
  kind: string | null | undefined,
  id: string | null | undefined,
  planId?: string | null,
): string | null {
  if (!id) return null;
  switch (kind) {
    case "plan":
      return `/plans/${id}`;
    case "initiative":
      return `/initiatives/${id}`;
    case "strategy_room":
      return `/strategy-rooms/${id}`;
    case "key_result":
      return planId ? `/plans/${planId}` : null;
    case "decision":
      return planId ? `/plans/${planId}#plan-decisions` : null;
    case "join_request":
      return "/settings?section=team-members";
    // A proposed action waits for approval on the Activity page.
    case "agent_action":
      return "/pace/activity";
    // A watch that fired: the Watches page lists it.
    case "watch_rule":
      return "/pace/watches";
    default:
      return null;
  }
}

export interface NotificationEntityRef {
  relatedEntityType: string | null;
  relatedEntityId: string | null;
}

/** Where a notification's row navigates to when clicked. */
export function hrefForNotification(n: NotificationEntityRef): string | null {
  return hrefForEntity(n.relatedEntityType, n.relatedEntityId);
}
