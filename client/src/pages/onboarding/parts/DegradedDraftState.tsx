// client/src/pages/onboarding/parts/DegradedDraftState.tsx
interface DegradedDraftStateProps {
  placeholderObjectiveTitles: string[];
  onTryAgain: () => void;
  onDiscard: () => void;
  onCommit: () => void;
  isCommitting: boolean;
  isDiscarding: boolean;
}

export function DegradedDraftState({
  placeholderObjectiveTitles,
  onTryAgain,
  onDiscard,
  onCommit,
  isCommitting,
  isDiscarding,
}: DegradedDraftStateProps) {
  const disableAll = isCommitting || isDiscarding;
  return (
    <div className="relative z-10 max-w-[760px] mx-auto text-center">
      <span data-testid="degraded-chip" className="stamp stamp-caution">
        Couldn&apos;t draft strategy
      </span>
      <p className="eyebrow mt-4">Draft</p>
      <h1 className="display mt-2" style={{ fontSize: "var(--step-3)" }}>
        Pace had <em>trouble</em> drafting your strategy.
      </h1>
      <p className="mt-2 text-(--ink-2) max-w-(--measure) mx-auto">
        This usually means the AI model hit a temporary issue or your inputs need more detail. Let&apos;s try again.
      </p>
      <details className="mt-5 mb-6 caption text-left max-w-[520px] mx-auto">
        <summary className="cursor-pointer">Show the placeholder plan</summary>
        <ul className="mt-2 pl-4.5">
          {placeholderObjectiveTitles.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </details>
      <div className="flex justify-center gap-2.5 flex-wrap">
        <button type="button" onClick={onTryAgain} disabled={disableAll} className="btn btn-ink [@media(pointer:coarse)]:min-h-11">
          Try again
        </button>
        <button type="button" onClick={onDiscard} disabled={disableAll} className="btn btn-line [@media(pointer:coarse)]:min-h-11">
          {isDiscarding ? "Discarding…" : "Discard and continue with Pace"}
        </button>
      </div>
      <button
        type="button"
        onClick={onCommit}
        disabled={disableAll}
        className="mt-3.5 bg-transparent border-0 text-(--ink-3) text-(length:--step--1) underline disabled:cursor-not-allowed"
      >
        Keep this anyway
      </button>
    </div>
  );
}
