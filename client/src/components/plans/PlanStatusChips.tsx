import { cn } from "@/lib/utils";
import { plansCopy } from "@/lib/copy/plans";
import type { StatusCounts, StatusFilter } from "@/lib/plans-filters";

/**
 * Status chip row for the Plans page (spec 6.4, rebrand phase 3 - Task 13).
 *
 * `.stamp` buttons with `aria-pressed`. The active chip gets `.stamp-accent`;
 * idle chips get `.stamp-quiet`. The "At risk" chip carries a small caution
 * dot to signal urgency at a glance.
 */

type ChipDef = {
  key: StatusFilter;
  label: string;
  dot?: boolean;
};

export interface PlanStatusChipsProps {
  active: StatusFilter;
  counts: StatusCounts;
  onChange: (next: StatusFilter) => void;
}

const CHIPS: ChipDef[] = [
  { key: "all", label: plansCopy.filters.all },
  { key: "active", label: plansCopy.filters.active },
  { key: "draft", label: plansCopy.filters.draft },
  { key: "at_risk", label: plansCopy.filters.atRisk, dot: true },
  { key: "archived", label: plansCopy.filters.archived },
];

export function PlanStatusChips({ active, counts, onChange }: PlanStatusChipsProps) {
  return (
    <div data-testid="plan-status-chips" className="flex gap-2 flex-wrap">
      {CHIPS.map((c) => {
        const isActive = active === c.key;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(c.key)}
            aria-pressed={isActive}
            data-testid={`plan-status-chip-${c.key}`}
            className={cn("stamp", isActive ? "stamp-accent" : "stamp-quiet")}
          >
            {c.dot && <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full bg-(--caution)" />}
            {c.label} {counts[c.key]}
          </button>
        );
      })}
    </div>
  );
}
