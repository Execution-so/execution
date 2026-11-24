import { tokens } from "@/lib/design-tokens";
import { initiativesCopy } from "@/lib/copy/initiatives";
import type { Filter, StatusCounts } from "./initiative-summary";

/**
 * Pill-row status filter for the Initiatives page (B3). Inline pill group with
 * a violet active state per the v2 design file. Each pill carries a count
 * chip - counts always reflect the full list (we filter AFTER counting).
 *
 * Renders into a single horizontal scroll-container on narrow viewports.
 */

type PillSpec = {
  filter: Filter;
  /** Optional dot color (Blocked uses red). */
  dotColor?: string;
};

const PILLS: ReadonlyArray<PillSpec> = [
  { filter: "All" },
  { filter: "Active" },
  { filter: "Planned" },
  { filter: "Blocked", dotColor: tokens.status.error },
  { filter: "Completed" },
  { filter: "Overdue", dotColor: tokens.status.error },
];

export type InitiativeFilterPillsProps = {
  active: Filter;
  onChange: (next: Filter) => void;
  counts: StatusCounts;
};

function countFor(counts: StatusCounts, f: Filter): number {
  switch (f) {
    case "All":       return counts.total;
    case "Active":    return counts.active;
    case "Planned":   return counts.planned;
    case "Blocked":   return counts.blocked;
    case "Completed": return counts.completed;
    case "Overdue":   return counts.overdue;
  }
}

export function InitiativeFilterPills({ active, onChange, counts }: InitiativeFilterPillsProps) {
  return (
    <div
      data-testid="initiative-filter-pills"
      style={{
        display: "inline-flex",
        maxWidth: "100%",
        overflowX: "auto",
        padding: 3,
        borderRadius: 8,
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
      }}
    >
      {PILLS.map(({ filter, dotColor }) => {
        const isActive = active === filter;
        const count = countFor(counts, filter);
        return (
          <button
            key={filter}
            type="button"
            data-testid={`initiative-filter-${filter.toLowerCase()}`}
            onClick={() => onChange(filter)}
            style={{
              padding: "5px 11px",
              borderRadius: 6,
              background: isActive ? tokens.bg.elevated : "transparent",
              border: "none",
              cursor: "pointer",
              color: isActive ? tokens.fg[1] : tokens.fg[4],
              font: `${isActive ? 600 : 500} 11.5px/1 Inter, system-ui, sans-serif`,
              display: "inline-flex",
              alignItems: "center",
              flexShrink: 0,
              gap: 6,
              transition: "background 120ms, color 120ms",
            }}
          >
            {dotColor && (
              <span
                aria-hidden
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: 999,
                  background: dotColor,
                }}
              />
            )}
            {filter === "All" ? initiativesCopy.filters.all : (initiativesCopy.status as Record<string, string>)[filter.toLowerCase()] ?? filter}
            <span
              style={{
                padding: "1px 5px",
                borderRadius: 3,
                background: isActive ? tokens.status.tonalBg.violet : tokens.bg.subtle,
                color: isActive ? tokens.status.tonalFg.violet : tokens.fg.muted,
                font: '500 10px/1 "JetBrains Mono", ui-monospace, monospace',
              }}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
