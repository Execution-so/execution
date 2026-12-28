// Wire contract for the Pace Ch.3 KR-detail read. Imported by BOTH the server
// (compute/route) and the client (hook/slot). Single source of truth — do not
// re-declare these shapes in server types.ts or the client hook.

export type KrTrajectorySignal =
  | "achieved" | "stalled" | "ahead_of_pace" | "on_pace" | "behind_pace";

export type KrCitationSource = "key_results" | "kr_checkins" | "initiatives";

export interface KrResolvedCitation {
  ref: string;          // "[1]"
  rowId: string;        // "kr_<uuid>" | "checkin_<uuid>" | "init_<uuid>"
  source: KrCitationSource;
  entityId: string;     // the UUID portion
  planId: string;       // for CitationChip deep-link (codex #10)
  krId: string;         // surface entity
}

export interface KrNarrativePayload {
  body: string;
  length: "narrative";
  citations: KrResolvedCitation[];
  primarySignal: KrTrajectorySignal; // server-computed
}

export type KrPaceNarrativeResponse =
  | { status: "loaded"; payload: KrNarrativePayload; modelUsed: string; computedAt: string; cacheAgeSec: number; degraded?: true }
  | { status: "empty"; reason: "no_checkins" | "too_new" }
  | { status: "computing" }
  | { status: "disabled"; tier: "free" }
  | { status: "failed"; reason: "output_invalid" | "banned_phrase" | "budget_exhausted" | "trial_ended" };
