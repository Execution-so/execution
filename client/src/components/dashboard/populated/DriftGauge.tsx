import { cn } from "@/lib/utils";

/**
 * DriftGauge - semicircle radial gauge for an overall 0-100 drift score.
 *
 * Pure visual primitive: data in (score), SVG out. No state, no fetching,
 * no frame (the card that mounts it owns the `.card` and the heading, as
 * DriftTrendChart does for DriftTrendCard).
 *
 * Tone derives from the score and maps to the kit's three status inks
 * (DESIGN.md 0.5), the same triple DriftTrendCard uses for its severity:
 *   0..39   -> green  -> steady   (LOW)
 *   40..69  -> amber  -> caution  (MEDIUM)
 *   70..100 -> red    -> drift    (HIGH)
 *
 * The arcs take their stroke from a kit class (`stroke-(--rule)` for the
 * track, `stroke-(--steady|--caution|--drift)` for the fill), the number is
 * a serif `.display` at `--step-3`, the tone a `.stamp`. Text no longer
 * scales with `size`: kit steps only. The wrapper's width and height are
 * the one inline value, a dynamic non-colour size, like the chart
 * placeholder.
 *
 * There is no animation on the arc, so `prefers-reduced-motion` needs no
 * extra gate.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 83-110, generalized to a configurable size with a 200px default
 * (the v2 design uses size=88; new dashboard surfaces want a larger hero).
 */
export interface DriftGaugeProps {
  /** 0..100. Values outside this range are clamped. */
  score: number;
  /** Width in px. The SVG renders a 2:1.72 aspect (semicircle + label). Default 200. */
  size?: number;
  className?: string;
}

type Tone = "green" | "amber" | "red";

export function getDriftTone(score: number): Tone {
  if (score >= 70) return "red";
  if (score >= 40) return "amber";
  return "green";
}

const TONE = {
  green: { label: "LOW", stroke: "stroke-(--steady)", stamp: "stamp-steady" },
  amber: { label: "MEDIUM", stroke: "stroke-(--caution)", stamp: "stamp-caution" },
  red: { label: "HIGH", stroke: "stroke-(--drift)", stamp: "stamp-drift" },
} as const;

export function DriftGauge({ score, size = 200, className }: DriftGaugeProps) {
  const clamped = Math.max(0, Math.min(100, score));
  const tone = getDriftTone(clamped);
  const kit = TONE[tone];

  const r = size * 0.42;
  const cx = size / 2;
  const cy = size * 0.78;
  const circumference = Math.PI * r;
  const dash = (clamped / 100) * circumference;
  const height = size * 0.86;
  const strokeWidth = Math.max(4, Math.round(size * 0.06));

  const arcPath = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;

  return (
    <div
      data-testid="drift-gauge"
      data-tone={tone}
      data-score={clamped}
      className={cn("relative leading-none", className)}
      style={{ width: size, height }}
    >
      <svg
        className="block"
        width={size}
        height={height}
        viewBox={`0 0 ${size} ${height}`}
        role="img"
        aria-label={`Drift score ${clamped} out of 100, ${kit.label.toLowerCase()}`}
      >
        <path
          data-testid="drift-gauge-track"
          d={arcPath}
          fill="none"
          className="stroke-(--rule)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
        <path
          data-testid="drift-gauge-fill"
          d={arcPath}
          fill="none"
          className={kit.stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
        />
      </svg>
      <div className="absolute right-0 bottom-0 left-0 flex flex-col items-center gap-1.5">
        <div className="display text-(length:--step-3)">{clamped}</div>
        <span data-testid="drift-gauge-tone-label" className={cn("stamp", kit.stamp)}>
          {kit.label}
        </span>
      </div>
    </div>
  );
}
