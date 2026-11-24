import { tokens } from "@/lib/design-tokens";
import { initiativesCopy } from "@/lib/copy/initiatives";
import type { StatusCounts } from "./initiative-summary";

/**
 * 5-card status summary for the Initiatives page (B3). Mirrors the
 * PageInitiatives.jsx mockup: a colored-square count tile + label + sub-copy.
 *
 * Layout: 5 columns at lg+, 2x2-then-1 stack on mobile per LANE SPEC.
 * No gradient tiles (visual budget = 0 here; only the "New initiative" CTA
 * in the header carries the gradient).
 */

type CardSpec = {
  key: keyof Omit<StatusCounts, "total">;
  label: string;
  sub: string;
  color: string;
};

const CARDS: ReadonlyArray<CardSpec> = [
  { key: "active",    label: initiativesCopy.status.active,    sub: initiativesCopy.statusSubcopy.active,    color: tokens.accent.violetLight },
  { key: "planned",   label: initiativesCopy.status.planned,   sub: initiativesCopy.statusSubcopy.planned,   color: tokens.fg[4] },
  { key: "blocked",   label: initiativesCopy.status.blocked,   sub: initiativesCopy.statusSubcopy.blocked,   color: tokens.status.error },
  { key: "drifting",  label: initiativesCopy.status.drifting,  sub: initiativesCopy.statusSubcopy.drifting,  color: tokens.status.warning },
  { key: "completed", label: initiativesCopy.status.completed, sub: initiativesCopy.statusSubcopy.completed, color: tokens.status.success },
];

export type InitiativeStatusSummaryProps = {
  counts: StatusCounts;
  /** Pluck a card visually when a filter is active. */
  highlight?: keyof Omit<StatusCounts, "total"> | null;
};

export function InitiativeStatusSummary({ counts, highlight }: InitiativeStatusSummaryProps) {
  return (
    <div
      data-testid="initiative-status-summary"
      className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 mb-4"
    >
      {CARDS.map((c) => {
        const value = counts[c.key];
        const isOn = highlight === c.key;
        return (
          <div
            key={c.key}
            data-testid={`initiative-summary-${c.key}`}
            style={{
              padding: "12px 14px",
              background: tokens.bg.surface,
              border: `1px solid ${isOn ? c.color + "55" : tokens.border.default}`,
              borderRadius: 10,
              display: "flex",
              alignItems: "center",
              gap: 14,
              transition: "border-color 120ms",
            }}
          >
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 8,
                background: c.color + "1A",
                border: `1px solid ${c.color}40`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                font: '700 16px Inter, system-ui, sans-serif',
                color: c.color,
                flexShrink: 0,
              }}
            >
              {value}
            </div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  font: '600 12px/1.2 Inter, system-ui, sans-serif',
                  color: tokens.fg[1],
                }}
              >
                {c.label}
              </div>
              <div
                style={{
                  font: '400 10.5px/1.3 Inter, system-ui, sans-serif',
                  color: tokens.fg.muted,
                  marginTop: 3,
                }}
              >
                {c.sub}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
