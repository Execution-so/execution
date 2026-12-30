import { useEffect, useId, useRef, useState } from "react";
import { tokens } from "@/lib/design-tokens";
import {
  CHART_VIEWBOX,
  PLOT_BOX,
  buildAreaPathD,
  buildForecastPathD,
  buildLinePathD,
  mapPointsToCoords,
  pctToY,
  type ChartPoint,
} from "./KrProgressChart.helpers";

/**
 * v2 KR progress chart - pure SVG, no Recharts.
 *
 * Renders 4 layers from back to front:
 *   1. Y-axis dashed grid + 0/25/50/75/100 mono labels
 *   2. Target trajectory (dashed green line from baseline to target marker)
 *   3. Actual area fill + actual line + check-in dots (latest one glowing)
 *   4. Pace forecast (dashed pink/violet curve extending the actual line)
 *
 * Animation: stroke-dashoffset path-length reveal on the actual line, 500ms
 * easeStandard. Honors prefers-reduced-motion. Re-mounting via `points`
 * identity will re-trigger the reveal - callers should memoize their
 * `points` array.
 */

export interface KrProgressChartProps {
  /**
   * Pre-computed chart points. Each entry needs date, label (empty string
   * to skip the x-axis tick), raw value, and `pct` (already clamped 0..100
   * relative to baseline → target).
   */
  points: ChartPoint[];
  /** Display value for the target marker label (e.g. "3" or "100%"). */
  targetLabel: string;
  /** Pace forecast tail visibility. Needs at least two actual points to establish a trend. */
  showForecast?: boolean;
  /** Optional className for outer wrapper. */
  className?: string;
  /**
   * Zero check-ins (G4): skip the actual/forecast lines and draw a flat
   * `--rule-strong` reference at the baseline instead. The dashed target
   * trajectory still renders; it needs no check-in data.
   */
  baselineOnly?: boolean;
}

const Y_GRID_TICKS = [0, 25, 50, 75, 100] as const;

export function KrProgressChart({
  points,
  targetLabel,
  showForecast = true,
  className,
  baselineOnly = false,
}: KrProgressChartProps) {
  const fillId = useId();
  const lineId = useId();
  const forecast = !baselineOnly && showForecast && points.length >= 2;
  const actual = baselineOnly ? [] : mapPointsToCoords(points);
  // Reserve the maximum forecast tail inside the plot instead of drawing past the card.
  const span = PLOT_BOX.xMax - PLOT_BOX.xMin;
  const mapped = forecast
    ? actual.map(p => ({ ...p, x: PLOT_BOX.xMin + (p.x - PLOT_BOX.xMin) * (span - 60) / span }))
    : actual;
  const lineD = baselineOnly ? "" : buildLinePathD(mapped);
  const areaD = baselineOnly ? "" : buildAreaPathD(mapped);
  const forecastD = forecast ? buildForecastPathD(mapped) : "";
  const last = mapped[mapped.length - 1];

  // Path-length reveal animation. Disabled when prefers-reduced-motion.
  const linePathRef = useRef<SVGPathElement | null>(null);
  const [pathLen, setPathLen] = useState<number | null>(null);
  const [animationKey] = useState(() => Math.random().toString(36).slice(2));

  useEffect(() => {
    const path = linePathRef.current;
    if (!path) return;
    try {
      // jsdom returns 0; that's fine - animation is a no-op there
      const len = path.getTotalLength?.() ?? 0;
      setPathLen(len > 0 ? len : null);
    } catch {
      setPathLen(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineD]);

  const reduceMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  return (
    <div className={className} data-testid={baselineOnly ? "kr-chart-baseline-only" : undefined}>
      <svg
        width="100%"
        height="auto"
        overflow="visible"
        className="max-sm:[&_text]:!text-[22px]"
        viewBox={`0 0 ${CHART_VIEWBOX.width} ${CHART_VIEWBOX.height}`}
        style={{ display: "block" }}
        role="img"
        aria-label="Key result progress over time"
        data-testid="kr-progress-chart"
      >
        <defs>
          <linearGradient id={`fill-${fillId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={tokens.accent.violet} stopOpacity="0.35" />
            <stop offset="100%" stopColor={tokens.accent.violet} stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`line-${lineId}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={tokens.accent.violet} />
            <stop offset="100%" stopColor={tokens.accent.violetLight} />
          </linearGradient>
        </defs>

        {/* Y-axis grid + labels */}
        {Y_GRID_TICKS.map((v) => {
          const y = pctToY(v);
          return (
            <g key={v}>
              <line
                x1={PLOT_BOX.xMin}
                y1={y}
                x2={PLOT_BOX.xMax}
                y2={y}
                stroke={tokens.border.default}
                strokeDasharray="2 4"
              />
              <text
                x={PLOT_BOX.xMin - 4}
                y={y + 4}
                textAnchor="end"
                style={{
                  font: '500 10px var(--mono)',
                  fill: tokens.fg.muted,
                }}
              >
                {v}
              </text>
            </g>
          );
        })}

        {/* Target trajectory - dashed line from (xMin, 0%) to (xMax, 100%) */}
        <line
          x1={PLOT_BOX.xMin}
          y1={pctToY(0)}
          x2={PLOT_BOX.xMax}
          y2={pctToY(100)}
          stroke={tokens.status.successLight}
          strokeWidth={1.5}
          strokeDasharray="4 4"
          opacity={0.6}
        />
        <circle
          cx={PLOT_BOX.xMax}
          cy={pctToY(100)}
          r={5}
          fill={tokens.status.successLight}
          stroke={tokens.bg.subtle}
          strokeWidth={2}
        />
        <text
          x={PLOT_BOX.xMax - 6}
          textAnchor="end"
          y={pctToY(100) - 8}
          style={{
            font: '600 10px var(--mono)',
            fill: tokens.status.successLight,
            letterSpacing: "0.04em",
          }}
        >
          TARGET {targetLabel}
        </text>

        {/* Baseline reference (G4): flat, zero check-ins yet */}
        {baselineOnly && (
          <line
            x1={PLOT_BOX.xMin}
            y1={pctToY(0)}
            x2={PLOT_BOX.xMax}
            y2={pctToY(0)}
            stroke={tokens.border.strong}
            strokeWidth={2}
          />
        )}

        {/* Actual area fill */}
        {areaD && <path d={areaD} fill={`url(#fill-${fillId})`} />}

        {/* Actual line - animated reveal */}
        {lineD && (
          <path
            ref={linePathRef}
            d={lineD}
            fill="none"
            stroke={`url(#line-${lineId})`}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={
              pathLen && !reduceMotion
                ? {
                    strokeDasharray: pathLen,
                    strokeDashoffset: pathLen,
                    animation: `kr-line-reveal-${animationKey} 500ms cubic-bezier(0.4,0,0.2,1) forwards`,
                  }
                : undefined
            }
          />
        )}

        {/* Data points */}
        {mapped.map((p, i) => {
          const isLast = i === mapped.length - 1;
          if (isLast) {
            return (
              <circle
                key={i}
                cx={p.x}
                cy={p.y}
                r={6}
                fill={tokens.accent.violetLight}
                stroke={tokens.bg.subtle}
                strokeWidth={2.5}
                style={{ filter: `drop-shadow(0 0 6px ${tokens.accent.violetLight})` }}
              />
            );
          }
          return (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={3.5}
              fill={tokens.accent.violetLight}
              stroke={tokens.bg.subtle}
              strokeWidth={2}
            />
          );
        })}

        {/* Pace forecast */}
        {forecastD && (
          <path
            d={forecastD}
            fill="none"
            stroke={tokens.status.errorLight}
            strokeWidth={2}
            strokeDasharray="3 3"
            opacity={0.7}
          />
        )}

        {/* X-axis labels (only points with non-empty label) */}
        {mapped
          .filter((p) => p.label)
          .map((p, i) => (
            <text
              key={i}
              x={p.x}
              y={CHART_VIEWBOX.height - 8}
              textAnchor={p.x < 100 ? "start" : p.x > 600 ? "end" : "middle"}
              style={{
                font: '500 10px var(--mono)',
                fill: tokens.fg.muted,
              }}
            >
              {p.label}
            </text>
          ))}
      </svg>
      {/* Animation keyframes - local to this chart instance via animationKey */}
      {pathLen && !reduceMotion && (
        <style>{`@keyframes kr-line-reveal-${animationKey} { to { stroke-dashoffset: 0; } }`}</style>
      )}
      {/* Marker for last point's coordinates so consumers can render badges externally if needed */}
      {last && <span data-testid="kr-progress-chart-last" hidden aria-hidden="true">{`${last.x},${last.y}`}</span>}
    </div>
  );
}
