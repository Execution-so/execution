import type { QuarterHealthRow } from "@/hooks/use-quarter-health";

/**
 * QuarterStatRow - replaces `QuarterHealthBar` (phase 3 rebrand, T11).
 *
 * Four `.kpi` stats (three where the workspace has no Drift Radar, see
 * `driftSignalsOpen`) read off the first active plan (multiple plans still
 * feed "Active plans"; a later task can decide how to surface plan #2+,
 * mirroring the old bar's single-plan behaviour). `driftSignalsOpen` is
 * passed in by the caller (`MomentumPage`) - it already has the composite
 * drift-signal breakdown computed for the rail, so this component stays a
 * pure renderer with no data fetching of its own.
 */
export interface QuarterStatRowProps {
  rows: QuarterHealthRow[];
  /** Left out where the workspace has no Drift Radar: the row is then three stats. */
  driftSignalsOpen?: number;
}

export function QuarterStatRow({ rows, driftSignalsOpen }: QuarterStatRowProps) {
  const primary = rows[0];
  const progress = primary ? Math.round(primary.currentProgressPct) : 0;
  const forecast = primary ? Math.round(primary.forecastFinalPct) : 0;
  const withDrift = driftSignalsOpen !== undefined;

  return (
    <div
      data-testid="quarter-stat-row"
      className={`grid grid-cols-2 gap-3 mt-6 ${withDrift ? "md:grid-cols-4" : "md:grid-cols-3"}`}
    >
      <div role="group" aria-label="Active plans" className="kpi">
        <div className="k">Active plans</div>
        <div className="v">{rows.length}</div>
      </div>
      <div role="group" aria-label="Quarter progress" className="kpi">
        <div className="k">Quarter progress</div>
        <div className="v">
          {progress}
          <span className="u">%</span>
        </div>
      </div>
      {/* Third of three: takes the whole second row on a phone, leaving no hole. */}
      <div
        role="group"
        aria-label="Forecast landing"
        className={withDrift ? "kpi" : "kpi col-span-2 md:col-span-1"}
      >
        <div className="k">Forecast landing</div>
        <div className="v">
          {forecast}
          <span className="u">%</span>
        </div>
      </div>
      {withDrift && (
        <div role="group" aria-label="Open drift signals" className="kpi">
          <div className="k">Open drift signals</div>
          <div className="v">{driftSignalsOpen}</div>
        </div>
      )}
    </div>
  );
}
