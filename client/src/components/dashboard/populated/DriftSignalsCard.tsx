import { cn } from "@/lib/utils";

/**
 * DriftSignalsCard - five-row breakdown of the weighted Drift composite score.
 *
 * Each row shows: status dot + signal name + weight + the kit `.bar` (0..100)
 * with tick marks at 40 and 70 + numeric score + a severity stamp, so users
 * can eyeball "where am I on the steady / caution / drift scale."
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 289-351, re-themed on the editorial kit (DESIGN.md 0.5): `.card`
 * shell, `.rulehead` header, `.row` rows, `.bar` fills, `.stamp-*` tones.
 * Tone follows the score with the same thresholds as the Momentum rail
 * (>= 70 drift, >= 40 caution, else accent). The bar-fill width is the only
 * inline style (DESIGN.md 0.6).
 *
 * Empty state: when every signal is at score 0 the surface still renders the
 * rows (so the user sees the model shape) but appends an "Awaiting first
 * signal" hint below the list.
 */

export interface DriftSignal {
  name: string;
  weight: number;
  score: number;
}

export interface DriftSignalsCardProps {
  signals: DriftSignal[];
  totalScore: number;
  onHowItWorks: () => void;
  className?: string;
}

const TONES = {
  high: { label: "HIGH", fill: "drift", stamp: "stamp-drift", dot: "bg-(--drift)" },
  med: { label: "MED", fill: "caution", stamp: "stamp-caution", dot: "bg-(--caution)" },
  low: { label: "LOW", fill: "", stamp: "stamp-accent", dot: "bg-(--ed-accent)" },
} as const;

function toneFor(score: number) {
  if (score >= 70) return TONES.high;
  if (score >= 40) return TONES.med;
  return TONES.low;
}

export function DriftSignalsCard({
  signals,
  totalScore,
  onHowItWorks,
  className,
}: DriftSignalsCardProps) {
  const allZero = signals.length > 0 && signals.every((s) => s.score === 0);

  return (
    <section
      data-testid="drift-signals-card"
      className={cn("card overflow-hidden", className)}
      aria-labelledby="drift-signals-card-title"
    >
      <div className="rulehead mx-4 mt-4 mb-3">
        <h2 id="drift-signals-card-title">Drift signals</h2>
        <span data-testid="drift-signals-total" className="caption font-mono">
          Weighted score · {totalScore}/100
        </span>
        <div className="actions">
          <button
            type="button"
            data-testid="drift-signals-how-it-works"
            className="btn btn-line btn-sm"
            onClick={onHowItWorks}
            aria-label="Explain how the drift score is computed"
          >
            How it works
          </button>
        </div>
      </div>

      {signals.map((s, i) => {
        const tone = toneFor(s.score);
        const pct = Math.max(0, Math.min(100, s.score));
        return (
          <div key={`${s.name}-${i}`} data-testid="drift-signal-row" className="row flex-wrap">
            <span className={`dot ${tone.dot}`} aria-hidden="true" />
            <div className="min-w-0 w-36">
              <div className="text-(length:--step--1) text-(--ink-1) truncate">{s.name}</div>
              <div className="caption font-mono">{s.weight}% WEIGHT</div>
            </div>
            <div
              role="progressbar"
              aria-label={`${s.name} drift score`}
              aria-valuenow={s.score}
              aria-valuemin={0}
              aria-valuemax={100}
              className="bar relative flex-1 basis-40"
            >
              <i
                data-testid="drift-signal-bar-fill"
                className={tone.fill}
                style={{ width: `${pct}%` }}
              />
              <span className="absolute inset-y-0 left-[40%] w-px bg-(--ink-4)" aria-hidden="true" />
              <span className="absolute inset-y-0 left-[70%] w-px bg-(--ink-4)" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2 justify-end w-24">
              <span className="font-mono text-(length:--step--1) text-(--ink-1)">{s.score}</span>
              <span className={`stamp ${tone.stamp}`}>{tone.label}</span>
            </div>
          </div>
        );
      })}
      {allZero && (
        <p data-testid="drift-signals-empty-hint" className="caption px-4 py-3">
          Awaiting first signal. Connect more integrations to power Drift signals.
        </p>
      )}
    </section>
  );
}
