// shared/onboarding-signals.ts
// Cold-start signal engine (Step-3) — shared wire contract.
// Mirrors shared/onboarding-reading.ts: the server composes these shapes; client
// hooks MUST NOT hand-mirror them. Card NUMBERS are locked server-side by the
// detector→substitution pipeline (no fabricated numbers); the client only renders.

/** Signal card type → drives color (D9): drift→amber, signal→cyan, head_start→green. */
export type SignalCardType = "drift" | "signal" | "head_start";

/** Tri-state run marker (drives the D8 reading-screen branch):
 *  running → loading; done-empty → silent auto-advance; done-with-signals → show the screen. */
export type SignalRunStatus = "running" | "done-with-signals" | "done-empty";

/** One narrated signal card. `prose` is server-composed with locked numbers already
 *  substituted in; `sourceLabel` is the human tool name (e.g. "Linear"). */
export interface SignalCardWire {
  type: SignalCardType;
  sourceLabel: string;
  prose: string;
}

/** One metric Pace auto-pulled from a connected tool during a signal run (origin:"agentic"). */
export interface AgenticRead {
  tool: string;        // catalog/source key, e.g. "posthog"
  metricKey: string;   // e.g. "wau"
  label: string;       // human label from agenticMetricLabel()
  value: number;
  unit: string;        // "count" | "usd" | "percent"
}

/** GET /api/onboarding/signals/status response body. */
export interface SignalStatusWire {
  status: SignalRunStatus;
  cards: SignalCardWire[];
  agenticReads?: AgenticRead[];
}

/** Persisted signal-run record (stored on the latest onboarding assistant message's
 *  metadata.signalRun, keyed by conversationId). Superset of the status wire plus the
 *  run identity + timestamps used for idempotency / lease (A1b) and reconstruction. */
export interface OnboardingSignalRun {
  /** hash(conversationId + profile-hash + integration-fingerprint + engine-version) — A1b. */
  runKey: string;
  status: SignalRunStatus;
  cards: SignalCardWire[];
  agenticReads?: AgenticRead[];
  /** ISO timestamp the run was claimed (lease/TTL anchor for a wedged `running`). */
  startedAt?: string;
  /** ISO timestamp the run settled (done-with-signals / done-empty). */
  computedAt?: string;
  /** Every metric an ok source read, persisted only (not on the status wire): the draft's baselines come from these. */
  metricReads?: MetricRead[];
}

/** One number a connected tool returned during the signal run. */
export interface MetricRead {
  tool: string;
  metricKey: string;
  label: string;
  value: number;
  unit: "count" | "usd" | "percent";
  origin: "deterministic" | "agentic";
  /** ISO timestamp the run settled. */
  readAt: string;
}
