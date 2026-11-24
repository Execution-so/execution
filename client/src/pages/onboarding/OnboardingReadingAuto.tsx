import { useEffect, useRef } from "react";
import { PaceOrb } from "@/components/pace/PaceOrb";
import { BrandMark } from "@/components/public/BrandMark";
import { StepStrip } from "./parts/StepStrip";
import { STEP_PILL_COPY } from "./stepper";
import { useReadingPoll } from "@/hooks/use-reading-poll";

interface Props {
  workspaceId: string;
  /**
   * Fired ONCE when the sampler reports done (or the 75s budget trips). Advancing
   * on `viewIsDone` is what preserves grounding: the sampler has persisted its
   * signals to workspace_signals before generation reads them. The caller maps
   * this to startGeneration() → the grounded draft.
   */
  onAdvance: () => void;
}

/**
 * Auto-advance Reading interstitial. Replaces the standalone Reading SCREEN
 * (OnboardingReading) in the live flow: it runs the SAME sampler poll
 * (useReadingPoll → POST /reading/start + grounding persistence) but shows a
 * clean, brief "reading…" state and auto-advances to generation on done - no
 * thin sidebar UI, no manual "Draft" click (consent folded into Connect's
 * Continue). The full per-source Reading screen returns here when the Step-3
 * cold-start signal engine is built to fill it with real signal cards.
 */
export function OnboardingReadingAuto({ workspaceId, onAdvance }: Props) {
  const { status, viewIsDone } = useReadingPoll(workspaceId);
  const advancedRef = useRef(false);

  useEffect(() => {
    // Advance exactly once. `onAdvance` is an inline arrow in the parent
    // (intentionally NOT useCallback'd, so startGeneration reads the CURRENT
    // conversationId - CLAUDE.md pitfall #20), so its identity churns and this
    // effect re-runs every render. advancedRef makes it fire once: React runs
    // effects sequentially and we set the ref synchronously before onAdvance, so
    // no second run passes the guard. startGeneration()'s setScreen("processing")
    // is synchronous → this component unmounts in the same flush. The ref is
    // fresh per mount, so a future re-entry into "reading" re-arms cleanly.
    if (viewIsDone && !advancedRef.current) {
      advancedRef.current = true;
      onAdvance();
    }
  }, [viewIsDone, onAdvance]);

  const sourceCount = status?.sourceCount ?? 0;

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
          Reading {sourceCount} {sourceCount === 1 ? "source" : "sources"} · read-only
        </span>
      </main>
    </div>
  );
}
