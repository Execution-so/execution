import type { CSSProperties } from "react";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { RailHeader } from "@/components/dashboard/shared/RailHeader";

/**
 * TeammatesRail - right-rail "Teammates" composite on the Team dashboard.
 * Lists teammates with a per-person momentum score (0-100), week-over-week
 * delta, and a binary status (on-track / at-risk). Used by leads to see who
 * needs attention without leaving the dashboard.
 *
 * Ported from
 * `get-velocity-v2-newdashboardscreens/project/app-pages/PageTeamDashboard.jsx:736-799`.
 *
 * Empty state: `You're flying solo - invite teammates to populate this rail.`
 * + an Invite CTA which triggers the consumer-provided `onInvite` handler.
 */

export type TeammateStatus = "on-track" | "at-risk";

export interface TeammateRow {
  id: string;
  name: string;
  role: string;
  /** Optional avatar URL (image) or solid color string (`#RRGGBB`/named) used as a fallback dot. */
  avatar?: string;
  score: number;
  /** Pre-formatted delta string like "+3" or "-2". */
  delta: string;
  status: TeammateStatus;
}

export interface TeammatesRailProps {
  mates: TeammateRow[];
  /** Total teammate count for the rail's "View all 14" footer/CTA. */
  totalCount: number;
  /** When supplied, renders an amber banner warning that some signals failed. */
  degraded?: { sources: string[] };
  onViewAll: () => void;
  onInvite: () => void;
  className?: string;
  /**
   * "card" (default) renders the boxed surface, unchanged. "none" drops the
   * box for placement in a `.railblk` list (Team dashboard, rebrand phase 3
   * T17). The header stays, since each railblk is its own labeled block.
   */
  frame?: "card" | "none";
}

const EMPTY_COPY =
  "You're flying solo - invite teammates to populate this rail.";

function isColor(value: string | undefined): value is string {
  if (!value) return false;
  // Treat anything that doesn't look like a URL or path as a CSS color.
  return !/^https?:|^\//i.test(value);
}

export function TeammatesRail({
  mates,
  totalCount,
  degraded,
  onViewAll,
  onInvite,
  className,
  frame = "card",
}: TeammatesRailProps) {
  const density = useDensity();
  const boxed = frame !== "none";

  const rowPad: CSSProperties = {
    paddingTop: density.rowPadY,
    paddingBottom: density.rowPadY,
    paddingLeft: 14,
    paddingRight: 14,
  };

  const isEmpty = mates.length === 0;

  // D9.2 empty-state copy switch - totalCount disambiguates loading vs solo vs no-momentum.
  let emptyCopy: string;
  if (totalCount === 0) emptyCopy = "No teammates yet.";
  else if (totalCount === 1) emptyCopy = EMPTY_COPY; // "You're flying solo..."
  else emptyCopy = "No teammates with momentum yet.";

  return (
    <section
      data-testid="teammates-rail"
      className={className}
      aria-label="Teammates"
      style={
        boxed
          ? {
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }
          : { display: "flex", flexDirection: "column" }
      }
    >
      {degraded && (
        <div
          data-testid="teammates-rail-degraded-banner"
          role="status"
          style={{
            padding: "6px 12px",
            background: `${tokens.status.warning}14`,
            borderBottom: `1px solid ${tokens.status.warning}40`,
            font: `400 11px/1.4 ${tokens.font.sans}`,
            color: tokens.status.warningLight,
          }}
        >
          Some signals are temporarily unavailable. Scores below may be
          incomplete.
        </div>
      )}
      <RailHeader
        icon="users"
        title="Teammates"
        count={isEmpty ? undefined : mates.length}
        ctaLabel={isEmpty ? undefined : `View all ${totalCount}`}
        onCtaClick={isEmpty ? undefined : onViewAll}
      />

      {isEmpty ? (
        <div
          data-testid="teammates-rail-empty"
          style={{
            paddingTop: 20,
            paddingBottom: 20,
            paddingLeft: 14,
            paddingRight: 14,
            color: tokens.fg[4],
            font: `400 12.5px/1.5 ${tokens.font.sans}`,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 12,
          }}
        >
          <span>{emptyCopy}</span>
          <button
            type="button"
            data-testid="teammates-rail-invite-empty"
            onClick={onInvite}
            style={{
              background: tokens.gradient.paceCta,
              border: "none",
              borderRadius: 6,
              padding: "6px 14px",
              font: `600 11.5px/1 ${tokens.font.sans}`,
              color: tokens.bg.canvas,
              cursor: "pointer",
              minHeight: 28,
            }}
          >
            Invite teammates
          </button>
        </div>
      ) : (
        <>
          {/* Sub-header explaining the metric */}
          <div
            data-testid="teammates-rail-subheader"
            style={{
              padding: "8px 14px",
              display: "flex",
              alignItems: "center",
              gap: 8,
              background: `${tokens.accent.violet}0A`,
              borderBottom: `1px solid ${tokens.border.subtle}`,
              font: `500 9.5px/1.3 ${tokens.font.mono}`,
              color: tokens.fg.muted,
              letterSpacing: "0.06em",
            }}
          >
            <span style={{ flex: 1 }}>NAME</span>
            <span title="Momentum score - 0 to 100, last 7 days">
              MOM. ·7D
            </span>
          </div>

          {mates.map((m, i) => {
            const isLast = i === mates.length - 1;
            const onTrack = m.status === "on-track";
            const deltaPositive = m.delta.startsWith("+");
            return (
              <div
                key={m.id}
                data-testid="teammates-rail-row"
                data-status={m.status}
                style={{
                  ...rowPad,
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  borderBottom: isLast
                    ? "none"
                    : `1px solid ${tokens.border.subtle}`,
                }}
              >
                {isColor(m.avatar) ? (
                  <div
                    aria-hidden="true"
                    data-testid="teammates-rail-avatar"
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 999,
                      background: m.avatar,
                      border: `1.5px solid ${tokens.border.default}`,
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <img
                    data-testid="teammates-rail-avatar"
                    src={m.avatar}
                    alt=""
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 999,
                      objectFit: "cover",
                      border: `1.5px solid ${tokens.border.default}`,
                      flexShrink: 0,
                    }}
                  />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      font: `500 11.5px/1.2 ${tokens.font.sans}`,
                      color: tokens.fg[2],
                    }}
                  >
                    {m.name}
                  </div>
                  <div
                    style={{
                      font: `400 10px/1 ${tokens.font.mono}`,
                      color: tokens.fg.muted,
                      letterSpacing: "0.04em",
                      marginTop: 2,
                      textTransform: "uppercase",
                    }}
                  >
                    {m.role}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div
                    data-testid="teammates-rail-score"
                    style={{
                      font: `600 13px/1 ${tokens.font.mono}`,
                      color: onTrack
                        ? tokens.status.successLight
                        : tokens.status.warningLight,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {m.score}
                    <span
                      style={{
                        font: `500 9.5px/1 ${tokens.font.mono}`,
                        color: tokens.fg[4],
                        marginLeft: 2,
                      }}
                    >
                      /100
                    </span>
                  </div>
                  <div
                    data-testid="teammates-rail-delta"
                    style={{
                      font: `500 9.5px/1 ${tokens.font.mono}`,
                      marginTop: 3,
                      letterSpacing: "0.04em",
                      color: deltaPositive
                        ? tokens.status.successLight
                        : tokens.status.errorLight,
                    }}
                  >
                    {m.delta} WoW
                  </div>
                </div>
              </div>
            );
          })}

          {/* Footer: how it's computed */}
          <div
            data-testid="teammates-rail-footer"
            style={{
              padding: "10px 14px",
              borderTop: `1px solid ${tokens.border.subtle}`,
              font: `400 10px/1.4 ${tokens.font.sans}`,
              color: tokens.fg.muted,
            }}
          >
            Reflects check-in cadence, initiative progress, and PR-merge
            activity over the last 7 days. Does not capture all teammate
            work.{" "}
            <button
              type="button"
              onClick={onViewAll}
              data-testid="teammates-rail-explain"
              style={{
                background: "transparent",
                border: "none",
                padding: 0,
                color: tokens.accent.violetLight,
                cursor: "pointer",
                font: `400 10px/1.4 ${tokens.font.sans}`,
              }}
            >
              How it's computed →
            </button>
          </div>
        </>
      )}
    </section>
  );
}
