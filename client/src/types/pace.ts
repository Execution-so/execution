/**
 * Client-side types for Pace narratives, mirroring
 * `server/lib/pace/dashboard-narrative/types.ts`.
 *
 * Kept hand-mirrored (not re-imported across the boundary) because the
 * server uses zod schemas; importing those into the client would pull
 * the entire zod runtime into every page bundle. The shapes are
 * load-bearing for the dashboard streaming hooks, so a change there
 * must be reflected here.
 */

export type PaceEntityType =
  | "kr"
  | "objective"
  | "plan"
  | "initiative"
  | "checkin"
  | "commit"
  | "driftFinding"
  | "team";

export interface PaceCitation {
  entityType: PaceEntityType;
  entityId: string;
  shortLabel: string;
  /**
   * Server-side enrichment (2026-05-23): attached to KR citations (planId only)
   * and checkin citations (planId + krId) so CitationChip can deep-link to
   * PlanDetail. Older cached payloads omit these.
   */
  planId?: string;
  krId?: string;
}

export interface PaceSentence {
  text: string;
  citations: PaceCitation[];
}

export interface PaceAction {
  verb: string;
  agentActionId?: string;
  payload: Record<string, unknown>;
}

export type PaceNarrativeSurface = "dashboard" | "team-dashboard";
export type PaceNarrativeVariant = "callout" | "narrative" | "read";

export interface PaceNarrative {
  id: string;
  surface: PaceNarrativeSurface;
  variant: PaceNarrativeVariant;
  sentences: PaceSentence[];
  proposedAction: PaceAction | null;
  computedAt: string;
  staleAfter: string;
}
