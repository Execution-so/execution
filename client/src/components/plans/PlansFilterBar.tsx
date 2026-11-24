import { Search } from "lucide-react";
import { plansCopy } from "@/lib/copy/plans";
import type { InsightFilter } from "@/lib/plans-filters";

/**
 * Filter row for the Plans page (spec 6.4, rebrand phase 3 - Task 13).
 *
 * A labelled search input (G15.2) plus the insight filter (D2: every
 * screen keeps today's features - Drifting / At risk / Stale / Zero
 * check-ins, restored after an earlier drop). The per-page team pill stays
 * dropped: the global team switcher (spec section 5, G11) already covers
 * team scoping.
 *
 * The insight filter is a labelled native `<select>` rather than a second
 * row of `.stamp` toggle buttons - it's a single mutually-exclusive choice
 * (including "none"), which a select expresses directly; a row of
 * aria-pressed stamps would imply a multi-select the state doesn't support.
 */

const INSIGHT_OPTIONS: { value: NonNullable<InsightFilter> | ""; label: string }[] = [
  { value: "", label: plansCopy.filters.insightFilterClear },
  { value: "drifting", label: plansCopy.filters.insights.drifting },
  { value: "atRisk", label: plansCopy.filters.insights.atRisk },
  { value: "stale", label: plansCopy.filters.insights.stale },
  { value: "noCheckins", label: plansCopy.filters.insights.noCheckins },
];

export interface PlansFilterBarProps {
  searchQuery: string;
  onSearchChange: (next: string) => void;
  insightFilter: InsightFilter;
  onInsightFilterChange: (next: InsightFilter) => void;
}

export function PlansFilterBar({
  searchQuery,
  onSearchChange,
  insightFilter,
  onInsightFilterChange,
}: PlansFilterBarProps) {
  return (
    <div data-testid="plans-filter-bar" className="flex flex-wrap items-end gap-3 mb-3.5">
      <div className="field flex-1 min-w-[220px] max-w-sm">
        <label htmlFor="plan-filter" className="label">
          Filter plans
        </label>
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-(--ink-3)" aria-hidden />
          <input
            id="plan-filter"
            data-testid="plans-search-input"
            className="input pl-8"
            placeholder={plansCopy.filters.searchPlaceholder}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      <div className="field w-48">
        <label htmlFor="plan-insight-filter" className="label">
          {plansCopy.filters.insightFilter}
        </label>
        <select
          id="plan-insight-filter"
          data-testid="plans-insight-filter"
          className="input"
          value={insightFilter ?? ""}
          onChange={(e) => onInsightFilterChange((e.target.value || null) as InsightFilter)}
        >
          {INSIGHT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
