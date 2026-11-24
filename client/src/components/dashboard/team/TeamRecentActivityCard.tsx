import type { CSSProperties } from "react";
import { Link } from "wouter";
import { tokens } from "@/lib/design-tokens";
import { Icon } from "@/components/shared/Atoms";
import { useDensity } from "@/hooks/use-density";

/**
 * TeamRecentActivityCard - populated team-activity feed on the Team
 * dashboard. Each event shows actor, verb, target label, and when.
 *
 * Ported from `PageTeamDashboard.jsx:469-544`.
 *
 * Empty: when `events.length === 0` render guidance copy.
 */

export interface TeamActivityEvent {
  id: string;
  actorName: string;
  /** Verb phrase, e.g. "updated", "commented on", "completed". */
  verb: string;
  targetLabel: string;
  when: string;
  /** When present, the row links to this URL (the target entity's page). */
  href?: string;
}

export interface TeamRecentActivityCardProps {
  events: TeamActivityEvent[];
  className?: string;
  /**
   * "card" (default) renders the boxed surface + its own header, unchanged.
   * "none" drops the box (for placement under a page-level `.rulehead`,
   * e.g. Team dashboard, rebrand phase 3 T17) and skips the internal header
   * so the title isn't shown twice.
   */
  frame?: "card" | "none";
}

const EMPTY_COPY = "No recent activity on this team.";

export function TeamRecentActivityCard({
  events,
  className,
  frame = "card",
}: TeamRecentActivityCardProps) {
  const density = useDensity();
  const boxed = frame !== "none";

  const rowPad: CSSProperties = {
    paddingTop: density.rowPadY,
    paddingBottom: density.rowPadY,
    paddingLeft: 16,
    paddingRight: 16,
  };

  return (
    <section
      data-testid="team-recent-activity-card"
      className={className}
      aria-label="Recent activity"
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
      {boxed && (
        <header
          style={{
            padding: "14px 16px",
            borderBottom: `1px solid ${tokens.border.subtle}`,
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <Icon name="activity" size={14} color="muted" />
          <span
            style={{
              font: `600 13.5px/1 ${tokens.font.sans}`,
              color: tokens.fg[1],
            }}
          >
            Recent activity
          </span>
        </header>
      )}

      {events.length === 0 ? (
        <div
          data-testid="team-recent-activity-empty"
          style={{
            ...rowPad,
            color: tokens.fg[4],
            font: `400 13px/1.5 ${tokens.font.sans}`,
            textAlign: "center",
            paddingTop: 24,
            paddingBottom: 24,
          }}
        >
          {EMPTY_COPY}
        </div>
      ) : (
        events.map((e, i) => {
          const rowStyle: CSSProperties = {
            ...rowPad,
            display: "flex",
            alignItems: "flex-start",
            gap: 11,
            borderBottom:
              i < events.length - 1
                ? `1px solid ${tokens.border.subtle}`
                : "none",
          };
          const body = (
            <>
              <div
                aria-hidden="true"
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 999,
                  background: `linear-gradient(135deg, ${tokens.accent.violetLight}, ${tokens.accent.pink})`,
                  border: `1.5px solid ${tokens.border.default}`,
                  flexShrink: 0,
                  marginTop: 1,
                }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 3,
                    flexWrap: "wrap",
                  }}
                >
                  <span
                    style={{
                      font: `600 12px/1 ${tokens.font.sans}`,
                      color: tokens.fg[2],
                    }}
                  >
                    {e.actorName}
                  </span>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 3,
                      height: 3,
                      borderRadius: 999,
                      background: tokens.border.strong,
                    }}
                  />
                  <span
                    style={{
                      font: `400 11px/1 ${tokens.font.sans}`,
                      color: tokens.fg.muted,
                    }}
                  >
                    {e.when}
                  </span>
                </div>
                <div
                  style={{
                    font: `400 12px/1.4 ${tokens.font.sans}`,
                    color: tokens.fg[3],
                  }}
                >
                  {e.verb}{" "}
                  <span style={{ color: tokens.fg[1] }}>{e.targetLabel}</span>
                </div>
              </div>
            </>
          );

          if (e.href) {
            return (
              <Link key={e.id} href={e.href} asChild>
                <a
                  href={e.href}
                  data-testid="team-recent-activity-row"
                  style={{ ...rowStyle, textDecoration: "none", color: "inherit" }}
                >
                  {body}
                </a>
              </Link>
            );
          }
          return (
            <div key={e.id} data-testid="team-recent-activity-row" style={rowStyle}>
              {body}
            </div>
          );
        })
      )}
    </section>
  );
}
