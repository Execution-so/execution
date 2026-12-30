import { cn } from "@/lib/utils";

/**
 * Plans page header (spec 6.4, rebrand phase 3 - Task 13).
 *
 * Eyebrow with the raw counts, the data-backed h1 sentence (G12; a skeleton
 * line while counts are loading, never a slogan), the view seg (the views
 * the page offers, in order - real buttons, aria-pressed, E13.2), and the
 * two create actions.
 */

export interface PlansHeaderProps {
  totals: { plans: number; krs: number; initiatives: number };
  views: { id: string; label: string }[];
  viewMode: string;
  onViewModeChange: (next: string) => void;
  onQuickCreate: () => void;
  onCreateWithAI: () => void;
  isLoadingCounts?: boolean;
}

/** CONTROLLER RULING R4: the counts headline pluralises each noun. */
function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

export function PlansHeader({
  totals,
  views,
  viewMode,
  onViewModeChange,
  onQuickCreate,
  onCreateWithAI,
  isLoadingCounts,
}: PlansHeaderProps) {
  return (
    <div
      data-testid="plans-header"
      data-coachmark-anchor="plans-header"
      className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between mb-5"
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <p className="eyebrow mb-1.5">
          {totals.plans} {totals.plans === 1 ? "PLAN" : "PLANS"} &middot; {totals.krs} {totals.krs === 1 ? "KEY RESULT" : "KEY RESULTS"} &middot; {totals.initiatives} {totals.initiatives === 1 ? "INITIATIVE" : "INITIATIVES"}
        </p>

        <div className="flex items-center gap-3.5 flex-wrap">
          {isLoadingCounts ? (
            <div className="skel h-8 w-72" aria-hidden />
          ) : (
            <h1>
              {plural(totals.plans, "plan")}, {plural(totals.krs, "key result")},{" "}
              {plural(totals.initiatives, "initiative")} this quarter.
            </h1>
          )}

          <div className="seg" role="group" aria-label="View" data-testid="plans-view-toggle">
            {views.map(({ id, label }) => {
              const active = viewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={cn(active && "sel")}
                  aria-pressed={active}
                  data-testid={`plans-view-toggle-${id}`}
                  onClick={() => onViewModeChange(id)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap" style={{ flexShrink: 0 }}>
        <button
          type="button"
          onClick={onQuickCreate}
          data-testid="plans-quick-create"
          className="btn btn-line btn-sm"
        >
          Quick create
        </button>
        <button
          type="button"
          onClick={onCreateWithAI}
          data-testid="plans-create-with-ai"
          className="btn btn-ink btn-sm"
        >
          Draft with Pace
        </button>
      </div>
    </div>
  );
}
