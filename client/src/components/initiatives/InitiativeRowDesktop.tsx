import { format } from "date-fns";
import { Calendar, Target, MoreHorizontal } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { Pill } from "@/components/shared/Atoms";
import { AssigneeAvatarStack } from "./AssigneeAvatarStack";
import { truncateKrTitle, formatKrTitleWithOverflow } from "./initiative-kr-display";
import { InitiativeDriftReason } from "./InitiativeDriftReason";
import type { Initiative } from "@/hooks/use-api";
import { parseDateOnly } from "@/lib/date-only";

/**
 * Desktop table row for the Initiatives v2 page (B3). Mirrors the
 * PageInitiatives.jsx 6-column grid:
 *   30px (radio)  |  1fr (name+desc+team+tag+owners)  |  140px (target)
 *   |  110px (status pill)  |  200px (progress)  |  32px (ellipsis)
 *
 * The full row is clickable → navigates to /initiatives/:id. The radio is
 * decorative for now (selection model is out of scope for B3 - the design
 * supports it but the multi-select bulk actions ship later).
 *
 * Mobile callers should use <InitiativeCardMobile> instead.
 */

export type InitiativeRowDesktopProps = {
  initiative: Initiative;
  team?: { name: string; color: string | null };
  /** Set when the initiative has an active drift finding: the row flags it and says why. */
  drift?: string;
  onClick?: () => void;
};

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

function ProgressBar({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  let bg = "transparent";
  if (clamped >= 60) bg = `linear-gradient(90deg, ${tokens.status.success}80, ${tokens.status.success})`;
  else if (clamped >= 30) bg = `linear-gradient(90deg, ${tokens.status.warning}80, ${tokens.status.warning})`;
  else if (clamped > 0) bg = `linear-gradient(90deg, ${tokens.status.error}80, ${tokens.status.error})`;
  return (
    <div style={{ flex: 1, height: 5, background: tokens.border.subtle, borderRadius: 999, overflow: "hidden" }}>
      <div style={{ width: `${clamped}%`, height: "100%", background: bg }} />
    </div>
  );
}

export function InitiativeRowDesktop({ initiative, team, drift, onClick }: InitiativeRowDesktopProps) {
  const isDrifting = !!drift;
  const density = useDensity();
  const pct = parseFloat(initiative.progressPercentage || "0");
  const statusKey = (initiative.status in STATUS_TO_TONE
    ? initiative.status
    : "not_started") as keyof typeof STATUS_TO_TONE;
  // When drifting, override the status pill to flag the drift (cross-cutting).
  const tone = isDrifting ? "amber" : STATUS_TO_TONE[statusKey];
  const label = isDrifting ? "Drifting" : STATUS_TO_LABEL[statusKey];

  return (
    <div
      data-testid="initiative-row-desktop"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
      style={{
        display: "grid",
        gridTemplateColumns: "30px 1fr 140px 110px 200px 32px",
        alignItems: "center",
        gap: 14,
        paddingTop: density.rowPadY,
        paddingBottom: density.rowPadY,
        paddingLeft: 18,
        paddingRight: 18,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        cursor: "pointer",
        background: "transparent",
        transition: "background 120ms",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = `${tokens.accent.violet}0A`;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = "transparent";
      }}
    >
      {/* Radio (decorative - selection ships later) */}
      <div
        aria-hidden
        style={{
          width: 18,
          height: 18,
          borderRadius: 999,
          border: `1.5px solid ${tokens.border.strong}`,
          background: "transparent",
        }}
      />

      {/* Name + desc + chips */}
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ font: '600 13.5px/1.3 Inter, system-ui, sans-serif', color: tokens.fg[1] }}>
            {initiative.title}
          </span>
          {isDrifting && (
            <Pill
              tone="red"
              dot={false}
              style={{ padding: "2px 6px", font: '600 9px/1 "JetBrains Mono", ui-monospace, monospace' }}
            >
              DRIFT
            </Pill>
          )}
        </div>
        {drift && <InitiativeDriftReason claim={drift} />}
        {initiative.description && (
          <div
            style={{
              font: '400 11.5px/1.3 Inter, system-ui, sans-serif',
              color: tokens.fg.muted,
              marginTop: 4,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {initiative.description}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 7, flexWrap: "wrap" }}>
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
                font: '500 10px/1 Inter, system-ui, sans-serif',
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
              data-testid="initiative-row-kr-chip"
              title={initiative.primaryKrTitle}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "2px 7px",
                borderRadius: 4,
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.subtle}`,
                font: '500 10px/1 Inter, system-ui, sans-serif',
                color: tokens.fg[3],
                maxWidth: 220,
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
          {initiative.assignees && initiative.assignees.length > 0 && (
            <AssigneeAvatarStack assignees={initiative.assignees} size="xs" max={3} />
          )}
        </div>
      </div>

      {/* Target date */}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          font: '500 12px/1 Inter, system-ui, sans-serif',
          color: tokens.fg[4],
        }}
      >
        <Calendar size={11} color={tokens.fg.muted} />
        {initiative.endDate ? format(parseDateOnly(initiative.endDate), "MMM d, yyyy") : "-"}
      </div>

      {/* Status pill */}
      <Pill
        tone={tone}
        dot
        style={{
          padding: "3px 8px",
          font: '600 10px/1 "JetBrains Mono", ui-monospace, monospace',
          letterSpacing: "0.06em",
          textTransform: "uppercase",
        }}
      >
        {label}
      </Pill>

      {/* Progress */}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <ProgressBar pct={pct} />
        <span
          style={{
            font: '600 12px/1 "JetBrains Mono", ui-monospace, monospace',
            color: tokens.fg[3],
            minWidth: 32,
            textAlign: "right",
          }}
        >
          {pct.toFixed(0)}%
        </span>
      </div>

      {/* Ellipsis menu (placeholder - actions live in InitiativeDetail) */}
      <button
        type="button"
        aria-label="Initiative actions"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "transparent",
          border: "none",
          color: tokens.fg.muted,
          cursor: "pointer",
          padding: 4,
          lineHeight: 0,
          borderRadius: 4,
        }}
      >
        <MoreHorizontal size={14} />
      </button>
    </div>
  );
}
