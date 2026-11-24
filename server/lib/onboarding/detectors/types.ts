// server/lib/onboarding/detectors/types.ts
// Shared types for the cold-start signal detector layer.
// Pure: no I/O, no clock reads.

export type SignalType = "drift" | "signal" | "head_start";

/** A locked number that may appear in a rendered card. */
export interface SignalFact {
  label: string;
  value: number;
  unit: string;
}

/** One candidate signal produced by a detector. */
export interface CandidateSignal {
  detector: string;        // "unownedWork" | "staleHighActivity" | "goalPace"
  type: SignalType;
  sources: string[];       // e.g. ["linear"] | ["stripe"]
  facts: SignalFact[];     // every number that may appear in the card
  computedClaim: string;   // bare fact string (fallback render + validation anchor) — NOT prose
  confidence: number;      // 0..1 — data sufficiency / match strength
  severity: number;        // 0..1 — how much it matters
  subject?: string;        // a name the copy may show (staleHighActivity: the project), never a number
}
