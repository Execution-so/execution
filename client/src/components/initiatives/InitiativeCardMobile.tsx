import { format } from "date-fns";
import { Target } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { Pill } from "@/components/shared/Atoms";
import { truncateKrTitle, formatKrTitleWithOverflow } from "./initiative-kr-display";
import { InitiativeDriftReason } from "./InitiativeDriftReason";
import type { Initiative } from "@/hooks/use-api";
import { parseDateOnly } from "@/lib/date-only";

/**
 * Mobile card variant of the Initiatives v2 row (B3). At <768px the table
 * collapses into a stacked card list per LANE SPEC §7. Each card surfaces:
 *   - title + drift flag
 *   - description (clamped 2 lines)
 *   - team chip
 *   - status pill + progress %
 *   - thin progress bar
 */

const STATUS_TO_TONE = {
  in_progress: "violet",
  not_started: "neutral",
  blocked: "red",
  completed: "green",
  cancelled: "neutral",
} as const;

const STATUS_TO_LABEL = {
  in_progress: "Active",
  not_started: "Planned",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;

export type InitiativeCardMobileProps = {
  initiative: Initiative;
  team?: { name: string; color: string | null };
  /** Set when the initiative has an active drift finding: the card flags it and says why. */
  drift?: string;
  onClick?: () => void;
};

export function InitiativeCardMobile({ initiative, team, drift, onClick }: InitiativeCardMobileProps) {
  const isDrifting = !!drift;
  const pct = Math.max(0, Math.min(100, parseFloat(initiative.progressPercentage || "0")));
  const statusKey = (initiative.status in STATUS_TO_TONE
    ? initiative.status
    : "not_started") as keyof typeof STATUS_TO_TONE;
  const tone = isDrifting ? "amber" : STATUS_TO_TONE[statusKey];
  const label = isDrifting ? "Drifting" : STATUS_TO_LABEL[statusKey];

  let bg = "transparent";
  if (pct >= 60) bg = `linear-gradient(90deg, ${tokens.status.success}80, ${tokens.status.success})`;
  else if (pct >= 30) bg = `linear-gradient(90deg, ${tokens.status.warning}80, ${tokens.status.warning})`;
  else if (pct > 0) bg = `linear-gradient(90deg, ${tokens.status.error}80, ${tokens.status.error})`;

  return (
    <button
      type="button"
      data-testid="initiative-card-mobile"
      onClick={onClick}
      style={{
        textAlign: "left",
        display: "block",
        width: "100%",
        padding: 14,
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 10,
        cursor: "pointer",
        marginBottom: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              font: '600 14px/1.3 var(--sans)',
              color: tokens.fg[1],
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {initiative.title}
          </div>
          {drift && <InitiativeDriftReason claim={drift} />}
          {initiative.description && (
            <div
              style={{
                font: '400 12px/1.4 var(--sans)',
                color: tokens.fg.muted,
                marginTop: 4,
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {initiative.description}
            </div>
          )}
        </div>
        <Pill
          tone={tone}
          dot
          style={{
            padding: "3px 8px",
            font: '600 10px/1 var(--mono)',
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            flexShrink: 0,
          }}
        >
          {label}
        </Pill>
      </div>
      {pct >= 100 && statusKey !== "completed" && statusKey !== "cancelled" && (
        <p className="caption mt-2">Task progress is complete. Update the initiative status manually.</p>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        {team && (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "2px 7px",
              borderRadius: 4,
              background: tokens.monoTag.violet.bg,
              border: `1px solid ${tokens.monoTag.violet.border}`,
              font: '500 10px/1 var(--sans)',
              color: tokens.monoTag.violet.fg,
            }}
          >
            <span
              aria-hidden
              style={{
                width: 5,
                height: 5,
                borderRadius: 999,
                background: team.color ?? tokens.accent.violetLight,
              }}
            />
            {team.name}
          </span>
        )}
        {initiative.primaryKrTitle && (
          <span
            data-testid="initiative-card-kr-chip"
            title={initiative.primaryKrTitle}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "2px 7px",
              borderRadius: 4,
              background: tokens.bg.subtle,
              border: `1px solid ${tokens.border.subtle}`,
              font: '500 10px/1 var(--sans)',
              color: tokens.fg[3],
              maxWidth: 200,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            <Target size={10} color={tokens.fg.muted} aria-hidden />
            {formatKrTitleWithOverflow(
              truncateKrTitle(initiative.primaryKrTitle),
              initiative.keyResultIds?.length ?? 0
            )}
          </span>
        )}
        {initiative.endDate && (
          <span
            style={{
              font: '500 11px/1 var(--sans)',
              color: tokens.fg[4],
            }}
          >
            {format(parseDateOnly(initiative.endDate), "MMM d, yyyy")}
          </span>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
        <div style={{ flex: 1, height: 4, background: tokens.border.subtle, borderRadius: 999, overflow: "hidden" }}>
          <div style={{ width: `${pct}%`, height: "100%", background: bg }} />
        </div>
        <span
          style={{
            font: '600 11px/1 var(--mono)',
            color: tokens.fg[3],
            minWidth: 30,
            textAlign: "right",
          }}
        >
          {pct.toFixed(0)}%
        </span>
      </div>
    </button>
  );
}
