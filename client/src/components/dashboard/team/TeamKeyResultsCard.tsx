import type { CSSProperties } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { Icon } from "@/components/shared/Atoms";
import { useDensity } from "@/hooks/use-density";
import { krDetailCopy } from "@/lib/copy/krDetail";

/**
 * TeamKeyResultsCard - populated team-KR list on the Team dashboard.
 * Shows owner, progress (current / target), status badge, and a delta hint.
 *
 * Ported from `PageTeamDashboard.jsx:294-403`. Pure presentational.
 *
 * Empty state: when `krs.length === 0` render guidance copy directing the
 * user to the Plans page.
 */

export interface TeamKr {
  id: string;
  title: string;
  ownerName: string;
  progressPct: number;
  status: string;
  targetValue: string | number;
  /** Null when nobody measured it yet: the row says so and shows no percent. */
  currentValue: string | number | null;
}

export interface TeamKeyResultsCardProps {
  krs: TeamKr[];
  onKrClick: (id: string) => void;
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

const EMPTY_COPY = "No KRs in this team yet.";

interface StatusPalette {
  bg: string;
  fg: string;
  label: string;
  bar: string;
}

function statusPalette(status: string): StatusPalette {
  const s = status.toLowerCase().replace(/[\s_]/g, "-");
  if (s === "on-track" || s === "achieved")
    return {
      bg: tokens.status.tonalBg.green,
      fg: tokens.status.tonalFg.green,
      label: s === "achieved" ? "ACHIEVED" : "ON TRACK",
      bar: tokens.status.successLight,
    };
  if (s === "at-risk")
    return {
      bg: tokens.status.tonalBg.amber,
      fg: tokens.status.tonalFg.amber,
      label: "AT RISK",
      bar: tokens.status.warningLight,
    };
  if (s === "behind" || s === "overdue")
    return {
      bg: tokens.status.tonalBg.red,
      fg: tokens.status.tonalFg.red,
      label: s === "overdue" ? "OVERDUE" : "BEHIND",
      bar: tokens.status.errorLight,
    };
  return {
    bg: tokens.status.tonalBg.neutral,
    fg: tokens.status.tonalFg.neutral,
    label: status.replace(/_/g, " ").toUpperCase(),
    bar: tokens.fg[4],
  };
}

function formatValue(v: string | number): string {
  return typeof v === "number" ? v.toLocaleString() : v;
}

export function TeamKeyResultsCard({
  krs,
  onKrClick,
  className,
  emptyCta,
  frame = "card",
}: TeamKeyResultsCardProps) {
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
      data-testid="team-key-results-card"
      className={className}
      aria-label="Team Key Results"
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
            <Icon name="target" size={14} color="muted" />
            <span
              style={{
                font: `600 13.5px/1 ${tokens.font.sans}`,
                color: tokens.fg[1],
              }}
            >
              Team Key Results
            </span>
            {krs.length > 0 && (
              <span
                style={{
                  font: `400 11.5px/1 ${tokens.font.sans}`,
                  color: tokens.fg.muted,
                }}
              >
                {krs.length} {krs.length === 1 ? "KR" : "KRs"}
              </span>
            )}
          </div>
        </header>
      )}

      {krs.length === 0 ? (
        <div
          data-testid="team-key-results-empty"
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
                data-testid="team-key-results-empty-cta"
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
        krs.map((kr, i) => {
          const pal = statusPalette(kr.status);
          return (
            <button
              key={kr.id}
              type="button"
              data-testid="team-kr-row"
              data-kr-id={kr.id}
              onClick={() => onKrClick(kr.id)}
              style={{
                ...rowPad,
                display: "grid",
                gridTemplateColumns: "1fr 200px 80px",
                alignItems: "center",
                gap: 18,
                background: "transparent",
                border: "none",
                textAlign: "left",
                cursor: "pointer",
                width: "100%",
                borderBottom:
                  i < krs.length - 1
                    ? `1px solid ${tokens.border.subtle}`
                    : "none",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                    marginBottom: 5,
                  }}
                >
                  <span
                    data-testid="team-kr-status-badge"
                    style={{
                      padding: "2px 6px",
                      borderRadius: 4,
                      font: `600 9px/1 ${tokens.font.mono}`,
                      letterSpacing: "0.06em",
                      background: pal.bg,
                      color: pal.fg,
                    }}
                  >
                    {pal.label}
                  </span>
                  <span
                    style={{
                      font: `400 10.5px/1 ${tokens.font.sans}`,
                      color: tokens.fg.muted,
                    }}
                  >
                    {kr.ownerName}
                  </span>
                </div>
                <div
                  style={{
                    font: `500 13px/1.35 ${tokens.font.sans}`,
                    color: tokens.fg[1],
                  }}
                >
                  {kr.title}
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
                  <span>
                    {kr.currentValue == null ? krDetailCopy.empty.noBaseline : formatValue(kr.currentValue)} /{" "}
                    {formatValue(kr.targetValue)}
                  </span>
                </div>
                <div
                  style={{
                    height: 6,
                    borderRadius: 999,
                    background: tokens.border.subtle,
                    overflow: "hidden",
                  }}
                >
                  <div
                    data-testid="team-kr-progress-bar"
                    style={{
                      width: `${Math.max(0, Math.min(kr.progressPct, 100))}%`,
                      height: "100%",
                      background: `linear-gradient(90deg, ${pal.bar}80, ${pal.bar})`,
                      borderRadius: 999,
                    }}
                  />
                </div>
              </div>
              <div
                style={{
                  font: `700 16px/1 ${tokens.font.mono}`,
                  color: tokens.fg[1],
                  textAlign: "right",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {kr.currentValue != null && `${kr.progressPct}%`}
              </div>
            </button>
          );
        })
      )}
    </section>
  );
}
