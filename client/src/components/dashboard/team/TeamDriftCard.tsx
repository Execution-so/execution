import type { CSSProperties } from "react";
import { tokens } from "@/lib/design-tokens";
import { Icon } from "@/components/shared/Atoms";
import { useDensity } from "@/hooks/use-density";

/**
 * TeamDriftCard (v3) - populated drift-findings list scoped to a single
 * team. Each row shows a severity dot + title + when.
 *
 * Loosely based on `PageTeamDashboard.jsx:407-465` - the design has both a
 * gauge + factors block. Per the eng-review consolidation, this v3 card is
 * a compact findings list (the gauge has moved to /drift-radar). The earlier
 * gauge+factors variant lived under TeamDriftCardV1.tsx and was retired
 * alongside the legacy TeamDashboard.tsx in Task 29.
 *
 * Empty: when `findings.length === 0` render guidance copy.
 */

export type TeamDriftSeverity = "red" | "amber" | "violet";

export interface TeamDriftFinding {
  id: string;
  title: string;
  severity: TeamDriftSeverity;
  when: string;
}

export interface TeamDriftCardProps {
  findings: TeamDriftFinding[];
  className?: string;
  /**
   * "card" (default) renders the boxed surface + its own header, unchanged.
   * "none" drops the box (for placement under a page-level `.rulehead`,
   * e.g. Team dashboard, rebrand phase 3 T17) and skips the internal header
   * so the title isn't shown twice.
   */
  frame?: "card" | "none";
}

const EMPTY_COPY = "No drift findings on this team.";

const SEV_COLOR: Record<TeamDriftSeverity, string> = {
  red: tokens.status.errorLight,
  amber: tokens.status.warningLight,
  violet: tokens.accent.violetLight,
};

const SEV_LABEL: Record<TeamDriftSeverity, string> = {
  red: "CRITICAL",
  amber: "WARNING",
  violet: "NUDGE",
};

export function TeamDriftCard({
  findings,
  className,
  frame = "card",
}: TeamDriftCardProps) {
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
      data-testid="team-drift-card"
      className={className}
      aria-label="Drift on this team"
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
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Icon name="compass" size={14} color="muted" />
            <span
              style={{
                font: `600 13.5px/1 ${tokens.font.sans}`,
                color: tokens.fg[1],
              }}
            >
              Drift on this team
            </span>
            {findings.length > 0 && (
              <span
                style={{
                  font: `400 11.5px/1 ${tokens.font.sans}`,
                  color: tokens.fg.muted,
                }}
              >
                {findings.length}
              </span>
            )}
          </div>
        </header>
      )}

      {findings.length === 0 ? (
        <div
          data-testid="team-drift-empty"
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
        findings.map((f, i) => {
          const dot = SEV_COLOR[f.severity];
          return (
            <div
              key={f.id}
              data-testid="team-drift-row"
              data-severity={f.severity}
              style={{
                ...rowPad,
                display: "flex",
                alignItems: "flex-start",
                gap: 11,
                borderBottom:
                  i < findings.length - 1
                    ? `1px solid ${tokens.border.subtle}`
                    : "none",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: dot,
                  marginTop: 6,
                  flexShrink: 0,
                  boxShadow: `0 0 5px ${dot}`,
                }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    font: `500 12px/1.4 ${tokens.font.sans}`,
                    color: tokens.fg[2],
                    marginBottom: 3,
                  }}
                >
                  {f.title}
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    font: `400 10px/1 ${tokens.font.mono}`,
                    color: tokens.fg.muted,
                    letterSpacing: "0.04em",
                  }}
                >
                  <span
                    aria-label={`severity ${SEV_LABEL[f.severity].toLowerCase()}`}
                  >
                    {SEV_LABEL[f.severity]}
                  </span>
                  <span style={{ width: 3, height: 3, borderRadius: 999, background: tokens.border.strong }} />
                  <span>{f.when.toUpperCase()}</span>
                </div>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
