/**
 * DraftStrategyCard - preview of Pace-drafted plans on the welcome dashboard.
 *
 * Design source: `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentumEmpty.jsx`
 * lines 279-353 (DraftStrategyCard composite), re-themed on the editorial
 * kit (DESIGN.md 0.5): `.rulehead` header (wraps its actions on phones, so
 * the NEEDS REVIEW stamp and the Open Plans button never break mid-word at
 * 393px), `.row` list, `.stamp-*` tags, `.btn-ink` / `.btn-line` CTAs.
 * Layout is Tailwind; no inline style.
 *
 * The list rendering is keyed on a stable `id` (not array index) so plan
 * reordering doesn't churn the DOM.
 */
import { ArrowRight } from "lucide-react";

export interface DraftStrategyPlan {
  id: string;
  type: "Plan";
  title: string;
  /** e.g. "3 KRs · 5 initiatives" */
  meta: string;
}

export interface DraftStrategyCardProps {
  plans: DraftStrategyPlan[];
  onReviewAndApprove: () => void;
  onStartOver: () => void;
  onOpenPlans: () => void;
  /** Pre-first-plan CTA (spec 6a Momentum row: "Draft with Pace"). Optional
   * since `plans.length === 0` is the only branch that renders it. */
  onDraftWithPace?: () => void;
}

export function DraftStrategyCard({
  plans,
  onReviewAndApprove,
  onStartOver,
  onOpenPlans,
  onDraftWithPace,
}: DraftStrategyCardProps) {
  return (
    <section data-testid="draft-strategy-card" aria-labelledby="draft-strategy-title">
      <div className="rulehead">
        <h2 id="draft-strategy-title">Pace's draft strategy</h2>
        <span className="stamp stamp-accent">NEEDS REVIEW</span>
        <div className="actions">
          <button
            type="button"
            onClick={onOpenPlans}
            data-testid="draft-strategy-open-plans"
            className="btn btn-line btn-sm"
          >
            Open Plans
            <ArrowRight size={12} />
          </button>
        </div>
      </div>
      {plans.length === 0 ? (
        <div data-testid="draft-strategy-empty" className="flex flex-col items-start gap-3">
          <p className="text-(--ink-2)">
            Nothing to watch yet. Draft your first strategy with Pace.
          </p>
          <button
            type="button"
            onClick={onDraftWithPace}
            data-testid="draft-strategy-draft-with-pace"
            className="btn btn-ink btn-sm"
          >
            Draft with Pace
          </button>
        </div>
      ) : (
        <>
          <ul>
            {plans.map((plan) => (
              <li
                key={plan.id}
                data-testid={`draft-strategy-plan-${plan.id}`}
                className="row px-0 first:border-t-0"
              >
                <span className="stamp stamp-quiet">{plan.type}</span>
                <div className="flex-1 min-w-0">
                  <h3 className="truncate">{plan.title}</h3>
                  <p className="caption">{plan.meta}</p>
                </div>
                <span
                  data-testid={`draft-strategy-plan-${plan.id}-draft-pill`}
                  className="stamp stamp-caution"
                >
                  DRAFT
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-3">
            <button
              type="button"
              onClick={onReviewAndApprove}
              data-testid="draft-strategy-review-approve"
              className="btn btn-ink btn-sm"
            >
              Review and approve all drafts
            </button>
            <button
              type="button"
              onClick={onStartOver}
              data-testid="draft-strategy-start-over"
              className="btn btn-line btn-sm"
            >
              Start over
            </button>
          </div>
        </>
      )}
    </section>
  );
}
