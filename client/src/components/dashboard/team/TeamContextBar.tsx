import { Users } from "lucide-react";
import posthog from "posthog-js";
import { tokens } from "@/lib/design-tokens";

/**
 * TeamContextBar - horizontal team-chip row at the top of the Team
 * dashboard. Active team is highlighted; clicking another chip switches
 * the active team via onTeamSwitch.
 *
 * Ported from `PageTeamDashboard.jsx:105-145`.
 *
 * Empty: returns null if `teams.length === 0` so the page doesn't render
 * an empty chrome strip.
 *
 * No density consumer - this is chrome, not a list/card body.
 */

export interface TeamContextTeam {
  id: string;
  name: string;
  /** Optional emoji prefix (e.g. "🚀"). */
  emoji?: string;
  /** Hex color used for the chip dot. Defaults to violet. */
  color?: string;
  /** Hint that this is the user's primary team. */
  isPrimary?: boolean;
}

export interface TeamContextBarProps {
  teams: TeamContextTeam[];
  activeTeamId: string;
  onTeamSwitch: (teamId: string) => void;
  className?: string;
  /** Workspace id for telemetry. */
  workspaceId?: string;
}

export function TeamContextBar({
  teams,
  activeTeamId,
  onTeamSwitch,
  className,
  workspaceId,
}: TeamContextBarProps) {
  if (teams.length === 0) return null;

  return (
    <nav
      data-testid="team-context-bar"
      aria-label="Switch team"
      className={className}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "12px 16px",
        background: tokens.bg.subtle,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: 11,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
        <Users size={13} color={tokens.fg.muted} aria-hidden="true" />
        <span
          style={{
            font: `500 11.5px/1 ${tokens.font.sans}`,
            color: tokens.fg[4],
          }}
        >
          Viewing
        </span>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {teams.map((t) => {
          const isActive = t.id === activeTeamId;
          const dotColor = t.color ?? tokens.accent.violet;
          return (
            <button
              key={t.id}
              type="button"
              data-testid="team-context-chip"
              data-team-id={t.id}
              data-active={isActive ? "true" : "false"}
              aria-pressed={isActive}
              aria-current={isActive ? "page" : undefined}
              onClick={() => {
                if (!isActive) {
                  posthog.capture("dashboard_team_switched", {
                    fromTeamId: activeTeamId,
                    toTeamId: t.id,
                    workspaceId,
                  });
                  onTeamSwitch(t.id);
                }
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                padding: "5px 11px",
                borderRadius: 7,
                background: isActive ? `${tokens.accent.violet}1A` : "transparent",
                border: `1px solid ${
                  isActive ? `${tokens.accent.violet}52` : tokens.border.subtle
                }`,
                cursor: isActive ? "default" : "pointer",
                color: isActive ? tokens.status.tonalFg.violet : tokens.fg[4],
                font: `${isActive ? 600 : 500} 12px/1 ${tokens.font.sans}`,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: dotColor,
                  boxShadow: isActive ? `0 0 6px ${dotColor}` : "none",
                }}
              />
              {t.emoji && (
                <span aria-hidden="true" style={{ marginRight: 1 }}>
                  {t.emoji}
                </span>
              )}
              <span>{t.name}</span>
              {t.isPrimary && (
                <span
                  data-testid="team-context-chip-primary"
                  aria-label="primary team"
                  style={{
                    marginLeft: 2,
                    font: `500 9.5px/1 ${tokens.font.mono}`,
                    color: tokens.accent.violetLight,
                    letterSpacing: "0.04em",
                  }}
                >
                  PRIMARY
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
