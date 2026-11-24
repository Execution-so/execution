interface DraftFooterProps {
  objectiveCount: number;
  keyResultCount: number;
  initiativeCount: number;
  elapsedSeconds: number;
  isCommitting: boolean;
  isDiscarding: boolean;
  onCommit: () => void;
  onDiscard: () => void;
  onRefine: () => void;
}

export function DraftFooter({
  objectiveCount,
  keyResultCount,
  initiativeCount,
  elapsedSeconds,
  isCommitting,
  isDiscarding,
  onCommit,
  onDiscard,
  onRefine,
}: DraftFooterProps) {
  const stats: Array<{ v: string; l: string }> = [
    { v: String(objectiveCount), l: "Objectives" },
    { v: String(keyResultCount), l: "Key Results" },
    // 4-step frame: new drafts have zero initiatives - only legacy drafts show the stat.
    ...(initiativeCount > 0 ? [{ v: String(initiativeCount), l: "Initiatives" }] : []),
    { v: `${elapsedSeconds}s`, l: "Drafted in" },
  ];

  const disableAll = isCommitting || isDiscarding;

  return (
    <div className="card flex items-center justify-between gap-5 flex-wrap px-5 py-4">
      <div className="flex items-center gap-4.5 flex-wrap">
        {stats.map((s) => (
          <div key={s.l} className="flex items-baseline gap-1.5">
            <span className="font-semibold text-(length:--step-1)">{s.v}</span>
            <span className="eyebrow">{s.l}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          className="btn btn-line btn-sm"
          onClick={onRefine}
          disabled={disableAll}
          data-testid="footer-refine"
        >
          Refine with Pace
        </button>
        <button
          type="button"
          className="btn btn-line btn-sm"
          onClick={onDiscard}
          disabled={disableAll}
          data-testid="footer-discard"
        >
          {isDiscarding ? "Discarding…" : "Discard draft"}
        </button>
        <button
          type="button"
          className="btn btn-ink btn-sm"
          onClick={onCommit}
          disabled={disableAll}
          data-testid="footer-commit"
        >
          {isCommitting ? "Saving…" : "Save & open workspace"}
        </button>
      </div>
    </div>
  );
}
