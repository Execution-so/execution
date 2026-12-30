/**
 * InsightsSkeletonCard - placeholder Drift Signals tile shown before any
 * activity has been logged. A faded mock chart sits behind an overlay
 * message explaining when real data will arrive.
 *
 * Design source: `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentumEmpty.jsx`
 * lines 357-405 (InsightsSkeletonCard composite), re-themed on the editorial
 * kit (DESIGN.md 0.5): `.card` shell, `.rulehead` header, `.stamp-quiet`
 * tag; the chart is inline SVG painted with kit variables. No inline style.
 *
 * v1 has no props: copy is intentionally static.
 */
export function InsightsSkeletonCard({ connected = false }: { connected?: boolean }) {
  return (
    <section
      data-testid="insights-skeleton-card"
      aria-labelledby="insights-skeleton-title"
      className="card px-4 pb-4 min-h-60"
    >
      <div className="rulehead mt-4">
        <h2 id="insights-skeleton-title">Drift signals</h2>
        <span className="stamp stamp-quiet">NO DATA YET</span>
      </div>

      {/* mock faded chart */}
      <div data-testid="insights-skeleton-chart" className="relative h-30">
        <svg
          className="w-full h-30 opacity-40"
          viewBox="0 0 480 120"
          preserveAspectRatio="none"
          aria-hidden
        >
          {[30, 60, 90].map((y) => (
            <line
              key={y}
              x1="0"
              y1={y}
              x2="480"
              y2={y}
              className="stroke-(--rule)"
              strokeDasharray="2 4"
              strokeWidth="1"
            />
          ))}
          <path
            d="M0 90 L60 80 L120 84 L180 70 L240 72 L300 60 L360 64 L420 50 L480 56 L480 120 L0 120 Z"
            className="fill-(--ed-accent-tint)"
          />
          <path
            d="M0 90 L60 80 L120 84 L180 70 L240 72 L300 60 L360 64 L420 50 L480 56"
            fill="none"
            className="stroke-(--ed-accent)"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        </svg>
        {/* overlay */}
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center bg-linear-to-b from-transparent to-(--surface) to-70%">
          <p className="text-(--ink-2) max-w-[340px]">
            Drift signals appear as activity builds up on your initiatives.
          </p>
          <p className="caption">{connected ? "Your source is connected. Link work to a Key Result to give Pace context." : "Connect a source or add work to an initiative."}</p>
        </div>
      </div>
    </section>
  );
}
