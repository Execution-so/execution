import { Lock } from "lucide-react";
import { planGlyph } from "@/lib/plan-glyph";
import { formatPlanDateRange } from "@/lib/plans-filters";
import { StatusStamp, type OwnerChip } from "./PlanRow";
import type { Plan } from "@/hooks/use-api";

/**
 * Mobile `.row` card variant of `PlanRow` (spec 6.4, G9, rebrand phase 3 -
 * Task 13). Three lines: name + status stamp, bar + mono caption, dates +
 * owner - shown below 768px in place of the table.
 */

export interface PlanCardProps {
  plan: Plan;
  owner?: OwnerChip;
  /** Mono caption next to the progress bar, e.g. "61% - week 7 of 13". */
  caption: string;
  onClick: () => void;
}

export function PlanCard({ plan, owner, caption, onClick }: PlanCardProps) {
  const progress = Math.round(parseFloat(plan.progressPercentage || "0"));

  return (
    <div className="row flex-col items-stretch gap-2" data-testid={`plan-card-${plan.id}`}>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onClick} className="flex items-center gap-2 min-w-0 text-left">
          <span className="mono-node shrink-0" aria-hidden>
            {planGlyph(plan.name)}
          </span>
          <span className="font-medium text-(--ink-1) truncate">{plan.name}</span>
          {plan.visibility === "private" && (
            <Lock size={11} className="text-(--ink-3) shrink-0" aria-label="Hidden from public roadmap links. Visible to workspace members.">
              <title>Hidden from public roadmap links. Visible to workspace members.</title>
            </Lock>
          )}
        </button>
        <StatusStamp status={plan.status} />
      </div>
      <div className="flex items-center gap-2.5">
        <div
          className="h-1.5 flex-1 rounded-full overflow-hidden bg-(--rule)"
          role="progressbar"
          aria-label="Plan progress"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full bg-(--ed-accent)" style={{ width: `${progress}%` }} />
        </div>
        <span className="font-mono text-xs text-(--ink-3) whitespace-nowrap">{caption}</span>
      </div>
      <div className="flex items-center justify-between text-xs text-(--ink-3)">
        <span>{formatPlanDateRange(plan.timePeriodStart, plan.timePeriodEnd)}</span>
        {owner && <span className="mono-node">{owner.initial}</span>}
      </div>
    </div>
  );
}
