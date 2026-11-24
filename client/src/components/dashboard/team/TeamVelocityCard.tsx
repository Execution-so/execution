import { tokens } from "@/lib/design-tokens";
import { Icon } from "@/components/shared/Atoms";

/**
 * TeamVelocityCard (v3) - compact velocity sparkline + current + delta on
 * the Team dashboard.
 *
 * Ported (simplified) from `PageTeamDashboard.jsx:548-646`. The earlier
 * 2-column "events per week + breakdown" variant lived under
 * TeamVelocityCardV1.tsx and was retired alongside the legacy
 * TeamDashboard.tsx in Task 29.
 *
 * Empty: when `series.length === 0` render copy + a sparse baseline.
 */

export interface TeamVelocityCardProps {
  series: number[];
  current: number;
  delta: number;
  className?: string;
}

const EMPTY_COPY = "Velocity will populate as initiatives ship.";

function buildLinePath(series: number[], width: number, height: number): string {
  if (series.length < 2) return "";
  const max = Math.max(...series);
  const min = Math.min(...series);
  const range = Math.max(1, max - min);
  return series
    .map((v, i) => {
      const x = (i * width) / (series.length - 1);
      const y = height - ((v - min) / range) * (height - 12) - 6;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

export function TeamVelocityCard({
  series,
  current,
  delta,
  className,
}: TeamVelocityCardProps) {
  const hasData = series.length > 0;
  const width = 240;
  const height = 60;
  const linePath = hasData ? buildLinePath(series, width, height) : "";

  const deltaUp = delta >= 0;
  const deltaColor = deltaUp
    ? tokens.status.successLight
    : tokens.status.errorLight;
  const deltaPrefix = deltaUp ? "+" : "";

  return (
    <section
      data-testid="team-velocity-card"
      className={className}
      aria-label="Team velocity"
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 12,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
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
          <Icon name="trending-up" size={14} color="muted" />
          <span
            style={{
              font: `600 13.5px/1 ${tokens.font.sans}`,
              color: tokens.fg[1],
            }}
          >
            Team velocity
          </span>
        </div>
        {hasData && (
          <span
            data-testid="team-velocity-delta"
            data-direction={deltaUp ? "up" : "down"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              font: `500 11px/1 ${tokens.font.mono}`,
              color: deltaColor,
              padding: "3px 7px",
              borderRadius: 4,
              background: deltaUp
                ? tokens.status.tonalBg.green
                : tokens.status.tonalBg.red,
            }}
          >
            {deltaPrefix}
            {delta}%
          </span>
        )}
      </header>

      {!hasData ? (
        <div
          data-testid="team-velocity-empty"
          style={{
            padding: "20px 16px 24px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
            textAlign: "center",
          }}
        >
          <div
            aria-hidden="true"
            style={{
              width: "60%",
              height: 1,
              background: `linear-gradient(90deg, transparent, ${tokens.border.subtle}, transparent)`,
            }}
          />
          <span
            style={{
              font: `400 13px/1.5 ${tokens.font.sans}`,
              color: tokens.fg[4],
            }}
          >
            {EMPTY_COPY}
          </span>
        </div>
      ) : (
        <div style={{ padding: "14px 16px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 10,
              marginBottom: 10,
            }}
          >
            <span
              data-testid="team-velocity-current"
              style={{
                font: `700 26px/1 ${tokens.font.mono}`,
                color: tokens.fg[1],
                letterSpacing: "-0.02em",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {current}
            </span>
            <span
              style={{
                font: `500 11.5px/1 ${tokens.font.sans}`,
                color: tokens.fg[4],
              }}
            >
              events this week
            </span>
          </div>
          <svg
            data-testid="team-velocity-sparkline"
            width="100%"
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            style={{ display: "block" }}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="tv-area" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={tokens.status.successLight}
                  stopOpacity="0.32"
                />
                <stop
                  offset="100%"
                  stopColor={tokens.status.successLight}
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path
              d={linePath}
              fill="none"
              stroke={tokens.status.successLight}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      )}
    </section>
  );
}
