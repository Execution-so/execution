import { useReadingPoll } from "./use-reading-poll";
import { useSignalsPoll } from "./use-signals-poll";
import type { ReadingStatusWire } from "@shared/onboarding-reading";
import type { SignalStatusWire } from "@shared/onboarding-signals";

/**
 * Phase values:
 *  - "running" - either poll is still in-flight (interstitial spinner)
 *  - "signals" - signal engine settled with cards → show the signal screen
 *  - "advance" - advance to the next step (reading done + no signals, or flag off)
 */
export type OnboardingReadingPhase = "running" | "signals" | "advance";

interface UseOnboardingReadingControllerOpts {
  workspaceId: string;
  /** Pace conversation ID used to key the signal run. Null disables signal poll. */
  conversationId: string | null;
  /**
   * Master flag for the signal engine (COLD_START_SIGNAL_ENGINE_ENABLED).
   * When false/undefined → flag-off parity (today's reading-only → advance behavior).
   * When true → full dual-poll path.
   */
  signalEngineEnabled?: boolean;
  /**
   * TEST SEAM: override the signal poll budget cap (default 90s).
   * Pass a tiny value (e.g. 50ms) in tests to exercise cap-trip behavior without
   * waiting 90 real seconds or fighting fake timers against MSW.
   */
  signalBudgetMs?: number;
}

interface OnboardingReadingControllerResult {
  /** Last-known reading status from useReadingPoll (null while initialising). */
  readingStatus: ReadingStatusWire | null;
  /** Last-known signal status from useSignalsPoll (null when flag off or initialising). */
  signalStatus: SignalStatusWire | null;
  /** Derived phase that drives which UI screen to render. */
  phase: OnboardingReadingPhase;
  /**
   * Re-POST /signals/start with the current run key.
   * Use when the user picks a PostHog project while the signal poll is already running
   * (e.g. the reading screen renders the picker for a lingering needsProjectSelection).
   * No-op when signal engine is disabled.
   */
  restart: () => void;
}

/**
 * Single-source controller that owns BOTH the reading poll and the signal poll.
 *
 * Iron rule (codex #13): ONLY this hook starts `useReadingPoll`. Presentation
 * components (`OnboardingReading`, `OnboardingReadingAuto`) must NOT call
 * `useReadingPoll` directly - they consume the output of this controller instead,
 * preventing double-POST to /reading/start.
 *
 * Phase logic:
 *   flag OFF  → phase = reading.viewIsDone ? "advance" : "running"
 *   flag ON   → phase = !signal.settled  ? "running"
 *                      : signal.signalStatus?.status === "done-with-signals" ? "signals"
 *                      : "advance"
 *   (A cap-tripped signal run has settled=true but status still "running"/null → "advance".)
 */
export function useOnboardingReadingController(
  opts: UseOnboardingReadingControllerOpts,
): OnboardingReadingControllerResult {
  const { workspaceId, conversationId, signalEngineEnabled, signalBudgetMs } = opts;

  // ── Reading poll (always runs - sampler persists connected-tool grounding) ──
  const reading = useReadingPoll(workspaceId);

  // ── Signal poll (only when the flag is on) ──────────────────────────────────
  const { signalStatus, settled, restart } = useSignalsPoll(workspaceId, conversationId, {
    enabled: signalEngineEnabled === true,
    ...(signalBudgetMs !== undefined ? { budgetMs: signalBudgetMs } : {}),
  });
  // Alias to match the prior variable name used in phase derivation below.
  const signal = { signalStatus, settled };

  // ── Phase derivation ────────────────────────────────────────────────────────
  let phase: OnboardingReadingPhase;

  if (signalEngineEnabled !== true) {
    // Flag OFF - parity with today's behavior: reading drives the gate.
    phase = reading.viewIsDone ? "advance" : "running";
  } else {
    // Flag ON - signal engine drives the gate.
    if (!signal.settled) {
      phase = "running";
    } else if (
      signal.signalStatus?.status === "done-with-signals" ||
      (signal.signalStatus?.agenticReads?.length ?? 0) > 0
    ) {
      // Show the reading screen when there are cards OR auto-pulled numbers to
      // surface (the latter covers anchored-but-no-card reads - the C1 case).
      phase = "signals";
    } else {
      // done-empty with nothing to show OR cap-tripped → advance.
      phase = "advance";
    }
  }

  return {
    readingStatus: reading.status,
    signalStatus: signal.signalStatus,
    phase,
    restart,
  };
}
