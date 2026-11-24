import { cn } from "@/lib/utils";
import { tokens } from "@/lib/design-tokens";

/**
 * DriftTrendChart - horizontal line + area chart for a daily drift series.
 *
 * Pure visual primitive: data in (number[]), SVG out. No state, no fetching.
 * Y-axis is fixed 0..100; x-axis spreads points evenly. Line uses the
 * violet tonal foreground token; area fill is a faint linear gradient
 * derived from the same hue.
 *
 * SVG attributes (stroke, fill, gradient stops) must be JS strings, so the
 * chart keeps `tokens.*` for them (CLAUDE.md, design-tokens rule); the only
 * inline style is the placeholder size, a dynamic non-colour value.
 *
 * Renders a "Need more history" placeholder when `data.length < 2` (a line
 * needs at least two points to be a line).
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 7-42. The original used a violet to pink gradient stroke and a
 * pulsing today-marker; we simplify to a single token-driven stroke and a
 * static today dot so the primitive stays purely visual and motion-free
 * (the dot is wrapped in `<g data-reduced-motion>` for callers who want to
 * layer pulse animation back on top via CSS).
 */
export interface DriftTrendChartProps {
  /** Daily drift scores 0..100, oldest to newest. */
  data: number[];
  width?: number;
  height?: number;
  className?: string;
}

const MIN_POINTS = 2;
const Y_PADDING_TOP = 10;
const Y_PADDING_BOTTOM = 8;

function clamp01to100(v: number): number {
  if (Number.isNaN(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

export function DriftTrendChart({
  data,
  width = 360,
  height = 120,
  className,
}: DriftTrendChartProps) {
  // Stable per-instance gradient ids so multiple charts on a page don't clash.
  const gradientPrefix = `drift-trend-${Math.abs(
    data.reduce((acc, v, i) => acc + v * (i + 1), width * height),
  )}`;
  const areaGradId = `${gradientPrefix}-area`;

  if (data.length < MIN_POINTS) {
    return (
      <div
        data-testid="drift-trend-chart-placeholder"
        className={cn(
          "caption flex items-center justify-center rounded-(--r-md) border border-dashed border-(--rule) bg-(--surface-in)",
          className,
        )}
        style={{ width, height }}
        role="img"
        aria-label="Drift trend, need more history"
      >
        Need more history
      </div>
    );
  }

  const max = 100;
  const usableHeight = height - Y_PADDING_TOP - Y_PADDING_BOTTOM;
  const xStep = width / (data.length - 1);
  const pts: Array<[number, number]> = data.map((v, i) => {
    const c = clamp01to100(v);
    return [i * xStep, height - (c / max) * usableHeight - Y_PADDING_BOTTOM];
  });

  const linePath = pts
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`,
    )
    .join(" ");
  const areaPath = `${linePath} L ${width.toFixed(1)} ${height} L 0 ${height} Z`;

  const lineColor = tokens.status.tonalFg.violet;
  const lastPoint = pts[pts.length - 1];

  return (
    <svg
      data-testid="drift-trend-chart"
      data-points={data.length}
      className={cn("block", className)}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Drift trend over ${data.length} days`}
    >
      <defs>
        <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tokens.accent.violetLight} stopOpacity="0.42" />
          <stop offset="100%" stopColor={tokens.accent.violetLight} stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Threshold gridlines at 40 and 70 */}
      {[40, 70].map((t) => {
        const y = height - (t / max) * usableHeight - Y_PADDING_BOTTOM;
        return (
          <line
            key={t}
            x1={0}
            x2={width}
            y1={y}
            y2={y}
            stroke={tokens.border.default}
            strokeDasharray="2 4"
            strokeWidth={1}
          />
        );
      })}
      <path data-testid="drift-trend-chart-area" d={areaPath} fill={`url(#${areaGradId})`} />
      <path
        data-testid="drift-trend-chart-line"
        d={linePath}
        fill="none"
        stroke={lineColor}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g data-reduced-motion>
        <circle
          data-testid="drift-trend-chart-today"
          cx={lastPoint[0]}
          cy={lastPoint[1]}
          r={4.5}
          fill={tokens.bg.canvas}
          stroke={tokens.accent.pink}
          strokeWidth={2}
        />
      </g>
    </svg>
  );
}
