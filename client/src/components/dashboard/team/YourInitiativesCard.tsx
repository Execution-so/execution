import type { CSSProperties } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { Icon } from "@/components/shared/Atoms";
import { useDensity } from "@/hooks/use-density";

/**
 * YourInitiativesCard - populated personal-initiatives card on the Team
 * dashboard. Lists initiatives the user owns with status badge, KR label,
 * progress bar, and optional due date.
 *
 * Ported from `PageTeamDashboard.jsx:185-290`. Pure presentational -
 * upstream supplies the filtered list of user-owned initiatives.
 *
 * Empty state: when `initiatives.length === 0` we render guidance copy
 * inside the card body so the surface keeps shape.
 */

export type YourInitiativeStatus =
  | "not_started"
  | "in_progress"
  | "blocked"
  | "completed";

export interface YourInitiative {
  id: string;
  title: string;
  status: YourInitiativeStatus;
  progressPct: number;
  krLabel: string;
  dueDate?: string;
}

export interface YourInitiativesCardProps {
  initiatives: YourInitiative[];
  onInitiativeClick: (id: string) => void;
  className?: string;
  /** Optional CTA rendered in the empty state. */
  emptyCta?: { label: string; href: string };
  /**
   * "card" (default) renders the boxed surface + its own header, unchanged.
   * "none" drops the box (for placement under a page-level `.rulehead`,
   * e.g. Team dashboard, rebrand phase 3 T17) and skips the internal header
   * so the title isn't shown twice.
   */
  frame?: "card" | "none";
}

const EMPTY_COPY = "You don't own any initiatives in this team yet.";

const STATUS_BADGE: Record<
  YourInitiativeStatus,
  { bg: string; fg: string; label: string }
> = {
  blocked: {
    bg: tokens.status.tonalBg.red,
    fg: tokens.status.tonalFg.red,
    label: "BLOCKED",
  },
  in_progress: {
    bg: tokens.status.tonalBg.violet,
    fg: tokens.status.tonalFg.violet,
    label: "ACTIVE",
  },
  not_started: {
    bg: `${tokens.fg.muted}1A`,
    fg: tokens.fg[3],
    label: "PLANNED",
  },
  completed: {
    bg: tokens.status.tonalBg.green,
    fg: tokens.status.tonalFg.green,
    label: "COMPLETED",
  },
};

const PROGRESS_COLOR: Record<YourInitiativeStatus, string> = {
  blocked: tokens.status.errorLight,
  in_progress: tokens.status.successLight,
  not_started: tokens.fg[4],
  completed: tokens.status.successLight,
};

export function YourInitiativesCard({
  initiatives,
  onInitiativeClick,
  className,
  emptyCta,
  frame = "card",
}: YourInitiativesCardProps) {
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
      data-testid="your-initiatives-card"
      className={className}
      aria-label="Your initiatives"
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
            <Icon name="rocket" size={14} color="muted" />
            <span
              style={{
                font: `600 13.5px/1 ${tokens.font.sans}`,
                color: tokens.fg[1],
              }}
            >
              Your initiatives
            </span>
            {initiatives.length > 0 && (
              <span
                style={{
                  font: `400 11.5px/1 ${tokens.font.sans}`,
                  color: tokens.fg.muted,
                }}
              >
                {initiatives.length} · you&rsquo;re the owner
              </span>
            )}
          </div>
        </header>
      )}

      {initiatives.length === 0 ? (
        <div
          data-testid="your-initiatives-empty"
          style={{
            ...rowPad,
            color: tokens.fg[4],
            font: `400 13px/1.5 ${tokens.font.sans}`,
            textAlign: "center",
            paddingTop: 24,
            paddingBottom: 24,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 12,
          }}
        >
          <span>{EMPTY_COPY}</span>
          {emptyCta && (
            <Link href={emptyCta.href} asChild>
              <a
                href={emptyCta.href}
                data-testid="your-initiatives-empty-cta"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 12px",
                  borderRadius: 8,
                  border: `1px solid ${tokens.border.default}`,
                  background: tokens.bg.elevated,
                  color: tokens.fg[1],
                  font: `500 12px/1 ${tokens.font.sans}`,
                  textDecoration: "none",
                  cursor: "pointer",
                }}
              >
                {emptyCta.label}
                <ArrowRight size={12} />
              </a>
            </Link>
          )}
        </div>
      ) : (
        initiatives.map((it, i) => {
          const badge = STATUS_BADGE[it.status];
          const progressColor = PROGRESS_COLOR[it.status];
          const isOverdue = !!it.dueDate?.includes("overdue");
          return (
            <button
              key={it.id}
              type="button"
              data-testid="your-initiative-row"
              data-initiative-id={it.id}
              onClick={() => onInitiativeClick(it.id)}
              style={{
                ...rowPad,
                display: "grid",
                gridTemplateColumns: "1fr 220px",
                alignItems: "center",
                gap: 14,
                background: "transparent",
                border: "none",
                textAlign: "left",
                cursor: "pointer",
                borderBottom:
                  i < initiatives.length - 1
                    ? `1px solid ${tokens.border.subtle}`
                    : "none",
                width: "100%",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 5,
                  }}
                >
                  <span
                    data-testid="your-initiative-status-badge"
                    style={{
                      padding: "2px 6px",
                      borderRadius: 4,
                      font: `600 9px/1 ${tokens.font.mono}`,
                      letterSpacing: "0.06em",
                      background: badge.bg,
                      color: badge.fg,
                    }}
                  >
                    {badge.label}
                  </span>
                  <span
                    style={{
                      font: `500 12.5px/1.2 ${tokens.font.sans}`,
                      color: tokens.fg[1],
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {it.title}
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    font: `400 10.5px/1.2 ${tokens.font.sans}`,
                    color: tokens.fg.muted,
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <Icon name="target" size={9} color="muted" />
                    delivers{" "}
                    <span style={{ color: tokens.fg[4] }}>{it.krLabel}</span>
                  </span>
                </div>
              </div>
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    marginBottom: 4,
                    font: `500 10.5px/1 ${tokens.font.mono}`,
                    color: tokens.fg[4],
                    letterSpacing: "0.04em",
                  }}
                >
                  <span>{it.progressPct}% complete</span>
                  {it.dueDate && (
                    <span
                      style={{
                        color: isOverdue
                          ? tokens.status.tonalFg.red
                          : tokens.fg.muted,
                      }}
                    >
                      {it.dueDate}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    height: 5,
                    borderRadius: 999,
                    background: tokens.border.subtle,
                    overflow: "hidden",
                  }}
                >
                  <div
                    data-testid="your-initiative-progress-bar"
                    style={{
                      width: `${Math.max(0, Math.min(it.progressPct, 100))}%`,
                      height: "100%",
                      background: `linear-gradient(90deg, ${progressColor}80, ${progressColor})`,
                      borderRadius: 999,
                    }}
                  />
                </div>
              </div>
            </button>
          );
        })
      )}
    </section>
  );
}
