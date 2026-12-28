import { useState } from "react";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { planGlyph } from "@/lib/plan-glyph";
import { statusToLabel, statusToTone, formatPlanDateRange } from "@/lib/plans-filters";
import { krDetailCopy } from "@/lib/copy/krDetail";
import type { Plan, KeyResult, Objective, Team } from "@/hooks/use-api";

/**
 * Desktop table row for the Plans list (spec 6.4, G9, rebrand phase 3 -
 * Task 13). `<tr className="planrow">` with a mono two-letter glyph tile
 * (`planGlyph`, G15.9), name + meta, a progress bar with a mono caption,
 * dates, a status stamp and an owner chip. Expanding lists the plan's
 * objectives with their own bars and percentages.
 */

export interface OwnerChip {
  initial: string;
  color: string;
}

const STAMP_CLASS: Record<ReturnType<typeof statusToTone>, string> = {
  green: "stamp-steady",
  amber: "stamp-caution",
  red: "stamp-drift",
  violet: "stamp-accent",
  neutral: "stamp-quiet",
};

export function StatusStamp({ status }: { status: string }) {
  return <span className={cn("stamp", STAMP_CLASS[statusToTone(status)])}>{statusToLabel(status)}</span>;
}

// Null when nobody measured it yet: it has no progress, not 0.
function krProgress(kr: KeyResult): number | null {
  if (kr.baseline == null || kr.currentValue == null) return null;
  const baseline = parseFloat(kr.baseline);
  const target = parseFloat(kr.target ?? "0");
  const current = parseFloat(kr.currentValue);
  if (target === baseline) return current >= target ? 100 : 0;
  return Math.max(0, Math.min(100, ((current - baseline) / (target - baseline)) * 100));
}

/** Mean progress of the measured Key Results; null when none is measured. */
export function measuredKrAverage(krs: KeyResult[]): number | null {
  const measured = krs.map(krProgress).filter((p): p is number => p != null);
  if (measured.length === 0) return null;
  return Math.round(measured.reduce((sum, p) => sum + p, 0) / measured.length);
}

function objectiveProgress(o: Objective & { keyResults?: KeyResult[] }): number | null {
  const krs = o.keyResults ?? [];
  if (krs.length === 0) return Math.round(parseFloat(o.progressPercentage ?? "0"));
  return measuredKrAverage(krs);
}

export interface PlanRowProps {
  plan: Plan;
  /** Already-grouped objectives for the expanded view. */
  objectives?: (Objective & { keyResults?: KeyResult[] })[];
  /** KR count for the closed-state subline. */
  krCount: number;
  /** Initiative count for the closed-state subline. */
  initiativeCount: number;
  /** Resolved team for the subline. */
  team?: Team | null;
  owner?: OwnerChip;
  /** Mono caption next to the progress bar, e.g. "61% - week 7 of 13". */
  caption: string;
  onClick: () => void;
  defaultExpanded?: boolean;
}

export function PlanRow({
  plan,
  objectives,
  krCount,
  initiativeCount,
  team,
  owner,
  caption,
  onClick,
  defaultExpanded = false,
}: PlanRowProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const progress = Math.round(parseFloat(plan.progressPercentage || "0"));
  const rows = objectives ?? [];

  return (
    <>
      <tr className="planrow" data-testid={`plan-row-${plan.id}`}>
        <td className="px-4 py-3">
          <div className="flex items-start gap-2.5">
            <button
              type="button"
              aria-label={expanded ? "Collapse plan" : "Expand plan"}
              onClick={() => setExpanded((v) => !v)}
              className="iconbtn mt-0.5"
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            <span className="mono-node shrink-0" aria-hidden>
              {planGlyph(plan.name)}
            </span>
            <div className="min-w-0">
              <button type="button" onClick={onClick} className="block max-w-full text-left font-medium text-(--ink-1)">
                <span className="truncate inline-block max-w-full align-bottom">{plan.name}</span>
                {plan.visibility === "private" && (
                  <Lock size={11} className="inline-block ml-1.5 text-(--ink-3)" aria-label="Hidden from public roadmap links. Visible to workspace members.">
                    <title>Hidden from public roadmap links. Visible to workspace members.</title>
                  </Lock>
                )}
              </button>
              <div className="text-xs text-(--ink-3) mt-0.5 truncate">
                {team ? `${team.name} · ` : ""}
                {krCount} {krCount === 1 ? "key result" : "key results"} &middot; {initiativeCount}{" "}
                {initiativeCount === 1 ? "initiative" : "initiatives"}
              </div>
              <div className="lg:hidden flex items-center gap-3 text-xs text-(--ink-3) mt-1.5">
                <span>{formatPlanDateRange(plan.timePeriodStart, plan.timePeriodEnd)}</span>
                {owner && <span className="mono-node">{owner.initial}</span>}
              </div>
            </div>
          </div>
        </td>
        <td className="px-4 py-3">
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
        </td>
        <td className="hidden lg:table-cell px-4 py-3 text-sm text-(--ink-2)">
          {formatPlanDateRange(plan.timePeriodStart, plan.timePeriodEnd)}
        </td>
        <td className="px-4 py-3">
          <StatusStamp status={plan.status} />
        </td>
        <td className="hidden lg:table-cell px-4 py-3 text-right">
          {owner && <span className="mono-node">{owner.initial}</span>}
        </td>
      </tr>
      {expanded && rows.length > 0 && (
        <tr>
          <td colSpan={5} className="bg-(--paper-2) px-4 py-3 border-t border-(--rule)">
            <div className="tree flex flex-col gap-2.5">
              {rows.map((o) => {
                const p = objectiveProgress(o);
                return (
                  <div key={o.id} className="flex items-center gap-3">
                    <span className="flex-1 text-sm text-(--ink-2) truncate">{o.title}</span>
                    <div className="h-1 w-24 rounded-full overflow-hidden bg-(--rule)">
                      <div className="h-full bg-(--steady)" style={{ width: `${p ?? 0}%` }} />
                    </div>
                    <span className="font-mono text-xs text-(--ink-3) min-w-9 whitespace-nowrap text-right">
                      {p == null ? krDetailCopy.empty.noBaseline : `${p}%`}
                    </span>
                  </div>
                );
              })}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
