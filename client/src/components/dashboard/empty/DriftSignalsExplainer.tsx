/**
 * DriftSignalsExplainer - five-row legend that explains how Pace blends the
 * drift signals into a single Drift Score, shown on the empty dashboard
 * alongside the InsightsSkeletonCard.
 *
 * Design source: `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentumEmpty.jsx`
 * lines 571-604 (5-signal legend block), re-themed on the editorial kit
 * (DESIGN.md 0.5): `.card` shell, `.rulehead` header, `.dot` status dots,
 * `.caption` metadata. No inline style.
 *
 * v1 has no props. Signal weights are intentionally inlined because they are
 * a product decision, not a render-time variable: if the weights ever change
 * in the backend scoring code, this list updates alongside it. The `name`
 * and `need` strings come straight from the spec.
 */
interface DriftSignalDef {
  name: string;
  weight: number;
  /** Tailwind background utility on a kit token, painted on the `.dot`. */
  dot: string;
  need: string;
}

const SIGNALS: DriftSignalDef[] = [
  { name: "Goal Drift", weight: 15, dot: "bg-(--drift)", need: "Activity" },
  { name: "Execution Drift", weight: 30, dot: "bg-(--caution)", need: "GitHub + KRs" },
  { name: "Momentum Drift", weight: 25, dot: "bg-(--caution)", need: "GitHub" },
  { name: "Focus Drift", weight: 20, dot: "bg-(--ed-accent)", need: "Pace chats" },
  { name: "Owner Engagement", weight: 10, dot: "bg-(--ed-accent)", need: "Owners" },
];

export function DriftSignalsExplainer({ full = true }: { full?: boolean }) {
  const visible = full ? SIGNALS : SIGNALS.slice(0, 2);
  return (
    <section
      data-testid="drift-signals-explainer"
      aria-labelledby="drift-signals-title"
      className="card px-4 pb-4"
    >
      <div className="rulehead mt-4">
        <h2 id="drift-signals-title">The {visible.length} drift signals</h2>
      </div>
      <p className="caption mb-3">
        Pace blends these into a single Drift Score so you catch problems before your next check-in.
      </p>
      <ul className="flex flex-col gap-2">
        {visible.map((signal) => (
          <li
            key={signal.name}
            data-testid={`drift-signal-${signal.name.toLowerCase().replace(/\s+/g, "-")}`}
            className="flex items-center gap-2.5"
          >
            <span className={`dot ${signal.dot}`} aria-hidden="true" />
            <span className="flex-1 text-(length:--step--1) text-(--ink-1)">{signal.name}</span>
            {full && <span className="caption font-mono">{signal.weight}%</span>}
            <span className="caption font-mono min-w-[78px] text-right">{signal.need}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Exported for parity with other surfaces that may need to introspect the legend (e.g. tests).
export const DRIFT_SIGNALS_DEFS = SIGNALS;
