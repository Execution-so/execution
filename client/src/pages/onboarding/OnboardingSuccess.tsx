import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { OnboardingDraftSummary } from "@shared/onboarding";
import { ObjectiveDraftCard } from "./parts/ObjectiveDraftCard";
import { DraftHeader } from "./parts/DraftHeader";
import { DraftFooter } from "./parts/DraftFooter";
import { DegradedDraftState } from "./parts/DegradedDraftState";
import { StepStrip } from "./parts/StepStrip";
import { BrandMark } from "@/components/public/BrandMark";
import { onboardingCopy } from "@/lib/copy/onboarding";

export interface OnboardingSuccessProps {
  draft: OnboardingDraftSummary;
  elapsedSeconds: number;
  isFallback: boolean;
  isCommitting: boolean;
  isDiscarding: boolean;
  onCommit: () => void;
  onDiscard: () => void;
  onRefine: () => void;
}

export function OnboardingSuccess({
  draft,
  elapsedSeconds,
  isFallback,
  isCommitting,
  isDiscarding,
  onCommit,
  onDiscard,
  onRefine,
}: OnboardingSuccessProps) {
  const [discardModalOpen, setDiscardModalOpen] = useState(false);

  const objectiveCount = draft.objectives.length;
  const keyResultCount = draft.objectives.reduce(
    (sum, o) => sum + o.keyResults.length,
    0,
  );
  const initiativeCount = draft.initiatives.length;
  const noBaselineCount = draft.objectives.reduce(
    (sum, o) => sum + o.keyResults.filter((k) => k.baseline == null).length,
    0,
  );

  // Design review D8: degenerate empty state - if Sonnet returned 0 objectives
  // (validator soft-warns rather than rejecting), force the degraded surface
  // so the user never sees an empty grid + "0 objectives, 0 KRs" subhead.
  const showDegraded = isFallback || objectiveCount === 0;

  const initiativesByObjectiveTitle = new Map<string, number>();
  for (const init of draft.initiatives) {
    initiativesByObjectiveTitle.set(
      init.linkedObjectiveTitle,
      (initiativesByObjectiveTitle.get(init.linkedObjectiveTitle) ?? 0) + 1,
    );
  }

  const handleDiscardConfirm = () => {
    setDiscardModalOpen(false);
    onDiscard();
  };

  // Design review D4: focus the headline on mount so screen-reader users
  // land in the success-screen landmark instead of the void left by the
  // unmounted processing screen.
  const headlineRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (showDegraded) return;
    requestAnimationFrame(() => {
      headlineRef.current?.focus();
    });
  }, [showDegraded]);

  const sweetSpot = objectiveCount === 4;
  const hasStretch = objectiveCount === 5;
  const mainGridObjectives = hasStretch
    ? draft.objectives.slice(0, 4)
    : draft.objectives;
  const stretchObjective = hasStretch ? draft.objectives[4] : null;

  // One column below md (a 252px floor two-up is 540px, wider than a phone, and
  // iOS zoomed the screen out). From md: two columns for the n=4 sweet spot,
  // auto-fit for n=3 / out-of-bounds. The 5th objective renders beneath the grid.
  const gridColumnsClass = sweetSpot
    ? "md:[grid-template-columns:repeat(2,minmax(252px,1fr))]"
    : "md:[grid-template-columns:repeat(auto-fit,minmax(252px,1fr))]";

  return (
    <div className="min-h-dvh bg-(--paper) text-(--ink-1)">
      <header className="topbar shrink-0">
        <BrandMark withWordmark />
      </header>

      <StepStrip screen="success" />

      <div className="px-6 py-7 md:px-8">
        {showDegraded ? (
          <DegradedDraftState
            placeholderObjectiveTitles={draft.objectives.map((o) => o.title)}
            onTryAgain={onRefine}
            onDiscard={() => {
              setDiscardModalOpen(false);
              /* skip modal in degraded state */ onDiscard();
            }}
            onCommit={onCommit}
            isCommitting={isCommitting}
            isDiscarding={isDiscarding}
          />
        ) : (
          // Design review D9: aria-labelledby wires the H1 in DraftHeader
          // (id="onboarding-success-headline") to this region so screen readers
          // announce "Review your first strategy." when entering the landmark.
          // Design review D7: motion.div restores Phase 1's stagger reveal -
          // orb header (DraftHeader has its own `initial` if needed), insight
          // card, grid, footer ease in over ~600ms. tabIndex=-1 + ref = focus
          // target for D4.
          <motion.div
            ref={headlineRef}
            tabIndex={-1}
            role="region"
            aria-labelledby="onboarding-success-headline"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: "easeOut" }}
            style={{
              position: "relative",
              zIndex: 1,
              maxWidth: 1180,
              margin: "0 auto",
              outline: "none",
            }}
          >
            <DraftHeader
              objectiveCount={objectiveCount}
              keyResultCount={keyResultCount}
              initiativeCount={initiativeCount}
              timePeriodStart={draft.timePeriodStart}
              timePeriodEnd={draft.timePeriodEnd}
              elapsedSeconds={elapsedSeconds}
              teamName={draft.teamScope?.teamName ?? null}
            />

            {/* Pace insight gradient card - only render when insight is non-empty.
              On rehydration after tab-close the insight is "" (not stored on plan
              per spec section "Storage helper"; persisting it is a Phase 2.5
              follow-up). On the first paint after generation, the orchestrator
              seeds the draft cache from the stream's complete event so insight is
              populated. After cache eviction or refresh, the gradient card is
              cleanly hidden. */}
            {draft.insight && (
              <div className="pacecard mb-4.5">
                <p className="eyebrow">
                  Pace&apos;s strategic call · why this shape
                </p>
                <p className="mt-1.5 font-medium text-(length:--step-0)">
                  {draft.insight}
                </p>
              </div>
            )}

            {/* Objective grid - adapts to count */}
            <div className={`grid grid-cols-1 gap-3 ${hasStretch ? "mb-3" : "mb-[18px]"} ${gridColumnsClass}`}>
              {mainGridObjectives.map((obj, i) => (
                <ObjectiveDraftCard
                  key={obj.id}
                  objective={obj}
                  initiativeCount={
                    initiativesByObjectiveTitle.get(obj.title) ?? 0
                  }
                  index={i}
                />
              ))}
            </div>

            {hasStretch && stretchObjective && (
              <div data-testid="stretch-objective" className="mb-4.5">
                <p className="eyebrow mb-2 text-left">
                  Pace also added, stretch
                </p>
                <ObjectiveDraftCard
                  objective={stretchObjective}
                  initiativeCount={
                    initiativesByObjectiveTitle.get(stretchObjective.title) ?? 0
                  }
                  index={4}
                  opacity={0.88}
                />
              </div>
            )}

            {noBaselineCount > 0 && (
              <p data-testid="draft-baseline-note" className="mb-2 text-sm text-(--ink-2)">
                {noBaselineCount === keyResultCount
                  ? onboardingCopy.success.noBaselineAll
                  : onboardingCopy.success.noBaselineSome(noBaselineCount)}
              </p>
            )}

            <p
              data-testid="draft-editable-hint"
              className="mb-3 text-sm text-muted-foreground"
            >
              {onboardingCopy.success.editableHint}
            </p>

            <DraftFooter
              objectiveCount={objectiveCount}
              keyResultCount={keyResultCount}
              initiativeCount={initiativeCount}
              elapsedSeconds={elapsedSeconds}
              isCommitting={isCommitting}
              isDiscarding={isDiscarding}
              onCommit={onCommit}
              onDiscard={() => setDiscardModalOpen(true)}
              onRefine={onRefine}
            />
          </motion.div>
        )}
      </div>

      <AlertDialog open={discardModalOpen} onOpenChange={setDiscardModalOpen}>
        <AlertDialogContent
          // Design review D5: Radix defaults focus to AlertDialogAction (the
          // destructive button). For destructive confirms, safer default is
          // Cancel - force focus there on open.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            requestAnimationFrame(() => {
              const cancel = document.querySelector<HTMLElement>(
                '[data-onboarding-discard-cancel="true"]',
              );
              cancel?.focus();
            });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              Pace will delete the {objectiveCount}{" "}
              {objectiveCount === 1 ? "objective" : "objectives"},{" "}
              {keyResultCount} key results
              {initiativeCount > 0
                ? `, and ${initiativeCount} initiatives`
                : ""}
              . Your conversation stays so you can start fresh.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              data-onboarding-discard-cancel="true"
              disabled={isDiscarding}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDiscardConfirm}
              disabled={isDiscarding}
              // Design review D10: use the kit's drift (error) family for the
              // destructive confirm instead of a one-off literal.
              style={{
                background: "var(--drift)",
                color: "var(--paper)",
                border: "1px solid var(--drift)",
              }}
            >
              {isDiscarding ? "Discarding…" : "Discard"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
