import { CircleDot, CircleX, Circle, CircleCheck, ArrowRight, type LucideIcon } from "lucide-react";
import { useDensity } from "@/hooks/use-density";
import { tokens } from "@/lib/design-tokens";

/**
 * 4-column ruled row of initiative status counters (Active / Blocked /
 * Planned / Completed). Ported from `PageTeamDashboard.jsx:149-181`, restyled
 * per spec 6.9 / G2 (Task 19, screenshot pass): this sits under the
 * `rulehead` "<team> initiatives by status" heading on /dashboard/team, a
 * secondary section, so it is ruled rather than four individually boxed
 * cards - only the page's primary .kpi stat row keeps the boxed look.
 *
 * Each column shows: status dot + label, big count, sub-text descriptor, and
 * a trailing arrow, separated by a hairline rule instead of a card border.
 * A tile marked `urgent` gets its dot glow and its count colour from the
 * caller (typically `--drift`) - no background tint.
 *
 * Density consumer: column inner padding scales with `useDensity()`
 * (cardPad). Grid gap also scales (cardStackGap), so the row keeps the same
 * vertical rhythm as the rest of the dashboard.
 */

export type InitiativeStatusLabel = "Active" | "Blocked" | "Planned" | "Completed";

export interface InitiativeStatusStat {
  label: InitiativeStatusLabel;
  value: number;
  /** Status dot color - caller picks from `tokens` (e.g. status.success). */
  color: string;
  /** Icon key. The implementation maps the four canonical labels to lucide
   *  icons but the prop is kept open for future variants. */
  icon: string;
  /** Short descriptor under the count, e.g. "4 owned by you". */
  sub: string;
  /** Red-tonal background variant for at-risk states. */
  urgent?: boolean;
}

export interface InitiativeStatusRowProps {
  stats: InitiativeStatusStat[];
}

const ICON_MAP: Record<string, LucideIcon> = {
  "circle-dot": CircleDot,
  "circle-x": CircleX,
  circle: Circle,
  "circle-check": CircleCheck,
};

function StatTile({ stat, padding }: { stat: InitiativeStatusStat; padding: number }) {
  const urgent = !!stat.urgent;
  return (
    <div
      data-testid={`initiative-status-tile-${stat.label.toLowerCase()}`}
      data-urgent={urgent ? "true" : "false"}
      style={{
        padding: `${padding}px ${padding + 2}px`,
        paddingLeft: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 11,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              background: stat.color,
              boxShadow: urgent ? `0 0 6px ${stat.color}` : "none",
              flexShrink: 0,
            }}
          />
          <span
            style={{
              font: `500 11.5px/1 ${tokens.font.sans}`,
              color: tokens.fg[4],
            }}
          >
            {stat.label}
          </span>
        </div>
        <ArrowRight size={10} color={tokens.fg.muted} />
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span
          style={{
            font: `700 30px/1 ${tokens.font.sans}`,
            color: stat.color,
            letterSpacing: "-0.02em",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {stat.value}
        </span>
        <span
          style={{
            font: `400 11px/1.2 ${tokens.font.sans}`,
            color: tokens.fg.muted,
          }}
        >
          {stat.sub}
        </span>
      </div>
    </div>
  );
}

export function InitiativeStatusRow({ stats }: InitiativeStatusRowProps) {
  const density = useDensity();
  // Currently the icon prop is informational - the four canonical labels
  // already map to dot+label chrome. Touch the map so the import isn't
  // tree-shaken away and downstream variants can flip to icon-led tiles
  // without a refactor.
  void ICON_MAP;
  return (
    <div
      data-testid="initiative-status-row"
      className="grid grid-cols-2 md:grid-cols-4"
      style={{
        gap: density.cardStackGap,
        borderTop: `1px solid ${tokens.border.subtle}`,
        paddingTop: density.cardPad,
      }}
    >
      {stats.map((stat) => (
        <StatTile key={stat.label} stat={stat} padding={density.cardPad} />
      ))}
    </div>
  );
}
