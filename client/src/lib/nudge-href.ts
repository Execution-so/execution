import type { PaceNudge } from "@/hooks/use-pace-nudges";

type Nudge = Pick<PaceNudge, "entityType" | "entityId" | "text">;

const seedsPace = (n: Nudge) => n.entityType !== "driftFinding" && n.entityType !== "initiative";

/** Where a sidebar nudge's "Review" link goes. A KR nudge has no plan id, so it opens Pace (the capability surface). */
export function nudgeHref(n: Nudge): string {
  switch (n.entityType) {
    case "driftFinding":
      return `/drift-radar#finding-${n.entityId}`;
    case "initiative":
      return `/initiatives/${n.entityId}`;
    case "kr":
    default:
      return "/pace";
  }
}

/**
 * What rides along with that link in the browser's history entry. A nudge
 * that opens Pace seeds the composer with its text, and the text names the
 * workspace's Key Results and numbers. PostHog records the address of every
 * page view, so the text travels here and never in the address.
 */
export function nudgeState(n: Nudge): { prefill: string } | undefined {
  return seedsPace(n) ? { prefill: n.text } : undefined;
}
