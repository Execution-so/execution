import { useEffect, useRef } from "react";
import { PaceOrb } from "@/components/pace/PaceOrb";
import { BrandMark } from "@/components/public/BrandMark";
import { StepStrip } from "./parts/StepStrip";
import { STEP_PILL_COPY } from "./stepper";
import { useOnboardingReadingController } from "@/hooks/use-onboarding-reading-controller";
import { OnboardingReading } from "./OnboardingReading";

interface Props {
  workspaceId: string;
  /** Pace conversation ID - keys the signal run. Required to enter this flow. */
  conversationId: string;
  /**
   * Fired ONCE on a settle-without-screen verdict (done-empty / error / cap).
   * The caller maps this to startGeneration() → the grounded draft.
   */
  onAdvance: () => void;
}

/**
 * C5 / decision D8: the signal-reading flow that mounts the C3 controller
 * (single owner of BOTH polls - codex #13) and renders by derived phase:
 *
 *   "running"  → the reading interstitial (PaceOrb spinner) while the engine works.
 *   "signals"  → the two-panel OnboardingReading screen (≥1 signal cleared the bar;
 *                this is the deliberate "Draft my strategy" pause).
 *   "advance"  → silent auto-advance to generation (done-empty / error / 90s cap).
 *                The signals still fold into the draft server-side (B5), so
 *                advancing here loses nothing - it's today's flag-off behavior.
 *
 * The controller is mounted EXACTLY ONCE here. Presentation components never
 * call the polls directly (iron rule, codex #13). Advance fires exactly once,
 * ref-guarded - mirroring OnboardingReadingAuto's advancedRef.
 */
export function SignalReadingFlow({ workspaceId, conversationId, onAdvance }: Props) {
  const { readingStatus, signalStatus, phase } = useOnboardingReadingController({
    workspaceId,
    conversationId,
    signalEngineEnabled: true,
  });
  const advancedRef = useRef(false);

  // D8: on a settle-without-signals verdict the controller derives phase="advance"
  // → silent auto-advance to generation (today's behavior). Advance EXACTLY once.
  // `onAdvance` is an inline arrow in the parent (intentionally NOT useCallback'd
  // so startGeneration reads the CURRENT conversationId - CLAUDE.md pitfall #20),
  // so its identity churns and this effect re-runs; the ref makes it fire once.
  // startGeneration()'s setScreen("processing") is synchronous → this component
  // unmounts in the same flush. The ref is fresh per mount, so a future re-entry
  // re-arms cleanly.
  useEffect(() => {
    if (phase === "advance" && !advancedRef.current) {
      advancedRef.current = true;
      onAdvance();
    }
  }, [phase, onAdvance]);

  if (phase === "signals") {
    // ≥1 signal cleared the bar → restore the two-panel screen (the pause beat).
    return (
      <OnboardingReading
        readingStatus={readingStatus}
        signalStatus={signalStatus}
        onAdvance={onAdvance}
        conversationId={conversationId}
        workspaceId={workspaceId}
      />
    );
  }

  // "running" (and the brief "advance" frame before the effect fires) → interstitial.
  return <ReadingInterstitial />;
}

/**
 * Presentation-only "reading…" interstitial. REPLICATES OnboardingReadingAuto's
 * look (PaceOrb 120 "thinking" + headline + paragraph + the kit shell) so the
 * flag-on "running" wait looks like today's interstitial.
 *
 * Intentional minor duplication - OnboardingReadingAuto must stay byte-identical
 * on the flag-off path, so we do NOT refactor it. (No sourceCount pill here: this
 * flow's controller owns the reading poll, and the interstitial doesn't surface
 * its count - the running state is brief and the signal verdict drives the screen.)
 */
function ReadingInterstitial() {
  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      <header className="topbar shrink-0">
        <BrandMark withWordmark />
        <span className="stamp stamp-accent ml-auto">{STEP_PILL_COPY.reading}</span>
      </header>

      <StepStrip screen="reading" />

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-10 md:px-10 text-center">
        <PaceOrb size={120} state="thinking" />

        <p className="eyebrow mt-8">Reading</p>
        <h1 className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
          Reading your <em>data</em>…
        </h1>
        <p className="mt-3 text-(--ink-2) max-w-(--measure)">
          Pace is pulling your real signals so its first strategy is grounded in what&apos;s actually
          happening. This only takes a moment.
        </p>

        <span role="status" aria-live="polite" className="stamp stamp-accent mt-6">
          Reading your signals · read-only
        </span>
      </main>
    </div>
  );
}
