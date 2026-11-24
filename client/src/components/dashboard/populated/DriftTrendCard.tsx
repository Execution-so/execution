import { cn } from "@/lib/utils";
import { DriftTrendChart } from "./DriftTrendChart";
import type { CardFrame } from "./card-frame";

/**
 * DriftTrendCard - wraps DriftTrendChart with the header chrome: the card
 * heading, the period seg (7d/30d/90d), the current score, the severity
 * stamp, the delta and the chart itself.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 355-407. The component is fully data-driven; period changes raise
 * `onPeriodChange` so the parent owns refetching.
 *
 * Re-themed on the editorial kit (DESIGN.md 0.5): the frame is `.card` (or
 * nothing when `frame="none"`, the Momentum case), the header is a
 * `.rulehead` with a real h2 and the period `.seg` in its `.actions`, the
 * score is serif `.display`, the severity a `.stamp`, the delta mono in
 * drift (up) or steady (down) ink. No inline style (DESIGN.md 0.6); the
 * chart fills the card width so a phone never clips it.
 *
 * Empty state: when `series.length < 7` we still render the card but show
 * a Pace-voice note in place of the chart.
 */

export type DriftTrendPeriod = "7d" | "30d" | "90d";
export type DriftSeverity = "LOW" | "MEDIUM" | "HIGH";

export interface DriftTrendCardProps {
  series: number[];
  period: DriftTrendPeriod;
  score: number;
  severity: DriftSeverity;
  delta: number; // % vs prior period
  onPeriodChange: (p: DriftTrendPeriod) => void;
  className?: string;
  frame?: CardFrame;
}

const PERIOD_OPTIONS: DriftTrendPeriod[] = ["7d", "30d", "90d"];

const SEVERITY_STAMP: Record<DriftSeverity, string> = {
  LOW: "stamp-steady",
  MEDIUM: "stamp-caution",
  HIGH: "stamp-drift",
};

const INSUFFICIENT_COPY = "The trend appears after seven days of drift scores.";

export function DriftTrendCard({
  series,
  period,
  score,
  severity,
  delta,
  onPeriodChange,
  className,
  frame = "card",
}: DriftTrendCardProps) {
  const hasHistory = series.length >= 7;
  const deltaSign = delta >= 0 ? "+" : "";
  const deltaUp = delta >= 0;

  return (
    <section
      data-testid="drift-trend-card"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="drift-trend-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="drift-trend-title">Drift trend</h2>
        <div className="actions">
          <div role="tablist" aria-label="Drift trend period" className="seg">
            {PERIOD_OPTIONS.map((p) => {
              const selected = p === period;
              return (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`drift-trend-period-${p}`}
                  className={cn(selected && "sel")}
                  onClick={() => onPeriodChange(p)}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-baseline gap-3 px-4">
        <span data-testid="drift-trend-score" className="display text-(length:--step-3)">
          {score}
        </span>
        <span data-testid="drift-trend-severity" className={cn("stamp", SEVERITY_STAMP[severity])}>
          {severity}
        </span>
        <span
          data-testid="drift-trend-delta"
          className={cn(
            "mono font-medium text-(length:--step--1)",
            deltaUp ? "text-(--drift)" : "text-(--steady)",
          )}
        >
          {deltaSign}
          {delta}%
        </span>
        <span className="caption">vs prior period</span>
      </div>

      <div className={cn("px-2", frame === "card" && "pb-2")}>
        {hasHistory ? (
          <DriftTrendChart data={series} width={560} height={130} className="w-full" />
        ) : (
          <p
            data-testid="drift-trend-card-insufficient-history"
            role="status"
            className="caption mono flex min-h-[130px] items-center justify-center rounded-(--r-md) border border-dashed border-(--rule) bg-(--surface-in) px-4 text-center"
          >
            {INSUFFICIENT_COPY}
          </p>
        )}
      </div>
    </section>
  );
}
