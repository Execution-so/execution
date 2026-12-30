/**
 * Shared response types for the Pace Ch.4 drift-finding narrative endpoint:
 *
 *   GET /api/workspaces/:wsId/drift-radar/findings/:findingId/pace-narrative
 *
 * These types are the wire contract between the server route handler
 * (`server/routes/drift-radar.ts` + `server/lib/pace/drift-finding-narrative/`)
 * and the React Query hook (`client/src/hooks/use-drift-finding-pace-narrative.ts`).
 *
 * Pre-fix the client maintained a hand-mirrored copy of these types to avoid
 * pulling server bundles into the client. That mirror silently drifted twice
 * in the first 24h after Ch.4 shipped (PR #84 added citation `planId`/`krId`;
 * PR #85 added `failed` derivedActionStatus + `errorCode`) — neither change
 * was reflected on the client side until this extraction.
 *
 * Pattern: matches `shared/onboarding.ts` and `shared/schema.ts` — single
 * source of truth in `shared/`, both server and client import from there.
 *
 * The Zod schemas + internal types (`DriftContextSnapshot`, `ComputeOutcome`,
 * `ROW_ID_PREFIX_TO_SOURCE`) intentionally stay in
 * `server/lib/pace/drift-finding-narrative/types.ts` — they have no client
 * consumer and pulling Zod into shared would force every client import to
 * tree-shake away the runtime.
 */

// ============================================================================
// Citation source enum + literal narrative primary-signal values
// ============================================================================

export type CitationSource =
  | "key_results"
  | "objectives"
  | "plans"
  | "initiatives"
  | "kr_checkins"
  | "drift_findings"
  | "audit_logs";

export const PRIMARY_SIGNAL_VALUES = [
  "goal_drift",
  "execution_drift",
  "momentum_drag",
  "owner_disengagement",
  "focus_drift",
] as const;

export type PrimarySignal = (typeof PRIMARY_SIGNAL_VALUES)[number];

// ============================================================================
// Citation row shape (resolved by the server, rendered by the client)
//
// Ch.4 v1.1: `planId` and `krId` are populated for `key_results` +
// `kr_checkins` citations so the client can deep-link to PlanDetail with
// the correct `?kr=` scroll anchor (see PR #84). Older cached payloads
// omit these — client must fall back gracefully.
// ============================================================================

export interface ResolvedCitation {
  ref: string; // "[1]"
  rowId: string; // "kr_<uuid>" / "init_<uuid>" / etc.
  source: CitationSource;
  entityId: string;
  externalUrl?: string;
  planId?: string;
  krId?: string;
}

// ============================================================================
// Stored proposed action (chip-facing — what gets rendered + submitted)
//
// SLACK_SEND_DM carries the chip's display state. The actual Slack-native
// user id used by the executor is stored separately on `agent_actions.actionPayload.userId`
// and is NEVER exposed here.
//
// CAPTURE_DECISION's `decisionId` is null until the user clicks Capture;
// the strategicDecisions row is written by the /from-pace-drift endpoint.
// ============================================================================

export type StoredProposedAction =
  | {
      type: "SLACK_SEND_DM";
      agentActionId: string;
      ownerUserId: string;
      draftedMessage: string;
    }
  | {
      type: "CAPTURE_DECISION";
      decisionId: string | null;
      title: string;
      rationale: string;
      linkedKrId: string | null;
    };

// ============================================================================
// Derived action status (read-time JOIN to agent_actions or strategic_decisions)
//
// Ch.4 v1.1: `failed` is a terminal state surfaced when agent_action.status =
// 'failed'. The chip renders a tombstone with translated error copy instead
// of looping the user through retries (PR #85). `errorCode` carries the
// executor's errorMessage so the client's translateError() can map it to
// user-readable text.
// ============================================================================

export type DerivedActionStatus =
  | {
      type: "SLACK_SEND_DM";
      status: "pending" | "accepted" | "expired";
      executedAt?: string;
      expiresAt?: string;
    }
  | { type: "SLACK_SEND_DM"; status: "failed"; errorCode?: string }
  | {
      type: "CAPTURE_DECISION";
      status: "pending" | "captured";
      decisionId?: string;
      capturedAt?: string;
      planId?: string;
    }
  | { type: "CAPTURE_DECISION"; status: "failed"; errorCode?: string };

// ============================================================================
// Persisted narrative payload (stored on pace_narratives.payload)
// ============================================================================

export interface DriftNarrativePayload {
  body: string;
  // Absent on a finding anchored on a Key Result: the five values describe an
  // initiative, and nothing on the client reads this field.
  primarySignal?: PrimarySignal;
  citations: ResolvedCitation[];
  sourceComputedAt: string;
  proposedAction?: StoredProposedAction;
}

// ============================================================================
// Top-level response envelope returned by the GET pace-narrative endpoint
// ============================================================================

export type DriftPaceNarrativeResponse =
  | {
      status: "loaded";
      payload: DriftNarrativePayload;
      modelUsed: string;
      computedAt: string;
      cacheAgeSec: number;
      derivedActionStatus?: DerivedActionStatus;
      degraded?: true;
    }
  | {
      status: "empty";
      reason: "not_high_severity" | "finding_resolved" | "budget_exhausted";
    }
  | { status: "computing" }
  | { status: "disabled"; tier: "free" }
  | { status: "failed"; reason: "output_invalid" | "banned_phrase" };
