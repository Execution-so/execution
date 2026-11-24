import { cn } from "@/lib/utils";
import type { CardFrame } from "./card-frame";

/**
 * InitiativeLeaderboard - top initiatives ranked by momentum, progress, or
 * at-risk severity. Mode tabs in the header let the user toggle ranking
 * criteria. Each row shows rank (01-05), title, team label, status stamp,
 * progress bar with momentum delta.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 796-868. The original hardcoded fixture data; this component is
 * data-driven and presentational. Sorting/filtering is the caller's job.
 *
 * Re-themed on the editorial kit (DESIGN.md 0.5): the frame is `.card` (or
 * nothing when `frame="none"`, the Momentum case), the header is a
 * `.rulehead` with a real h2 and the mode tabs as a `.seg` in its
 * `.actions`, each initiative is a `.row` on a shared grid, statuses are
 * `.stamp-*`, the progress bar is the kit `.bar`. The bar fill width is the
 * only inline style (DESIGN.md 0.6). The Settings density pref no longer
 * reaches this card.
 *
 * Empty state: when `initiatives.length === 0` we surface guidance text
 * inside the body so the leaderboard surface always has shape.
 */

export type LeaderboardMode = "momentum" | "progress" | "at_risk";

export interface LeaderboardInitiative {
  id: string;
  rank: number;
  title: string;
  momentum?: number;
  progress?: number;
  status: string;
  teamLabel?: string;
}

export interface InitiativeLeaderboardProps {
  mode: LeaderboardMode;
  onModeChange: (mode: LeaderboardMode) => void;
  initiatives: LeaderboardInitiative[];
  className?: string;
  frame?: CardFrame;
}

const MODES: { value: LeaderboardMode; label: string }[] = [
  { value: "momentum", label: "Momentum" },
  { value: "progress", label: "Progress" },
  { value: "at_risk", label: "At risk" },
];

// Kit tone per initiative status: the stamp class and the `.bar > i` fill class.
const TONE: Record<string, { stamp: string; fill: string }> = {
  on_track: { stamp: "stamp-steady", fill: "steady" },
  in_progress: { stamp: "stamp-steady", fill: "steady" },
  completed: { stamp: "stamp-steady", fill: "steady" },
  at_risk: { stamp: "stamp-caution", fill: "caution" },
  blocked: { stamp: "stamp-drift", fill: "drift" },
  behind: { stamp: "stamp-drift", fill: "drift" },
};

const QUIET = { stamp: "stamp-quiet", fill: "" };

function toneFor(status: string) {
  return TONE[status.toLowerCase()] ?? QUIET;
}

const EMPTY_COPY =
  "No initiatives launched yet. Define one inside a Plan to populate the leaderboard.";

// One grid for every row. Phones: rank, title block, status stamp, and the
// progress block drops under the title. md and up: four columns.
const GRID =
  "grid grid-cols-[28px_minmax(0,1fr)_auto] gap-y-1 items-center md:grid-cols-[28px_minmax(0,1fr)_90px_minmax(0,1fr)]";

export function InitiativeLeaderboard({
  mode,
  onModeChange,
  initiatives,
  className,
  frame = "card",
}: InitiativeLeaderboardProps) {
  return (
    <section
      data-testid="initiative-leaderboard"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="initiative-leaderboard-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="initiative-leaderboard-title">Top initiatives</h2>
        <div className="actions">
          <div role="tablist" aria-label="Sort initiatives by" className="seg">
            {MODES.map((m) => {
              const active = m.value === mode;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`leaderboard-mode-${m.value}`}
                  className={cn(active && "sel")}
                  onClick={() => onModeChange(m.value)}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {initiatives.length === 0 ? (
        <p data-testid="initiative-leaderboard-empty" className="caption px-4 py-6 text-center">
          {EMPTY_COPY}
        </p>
      ) : (
        initiatives.map((it) => {
          const tone = toneFor(it.status);
          const momentum = it.momentum ?? 0;
          const momentumPositive = momentum >= 0;
          const progress = Math.max(0, Math.min(100, it.progress ?? 0));
          const rank = it.rank.toString().padStart(2, "0");
          return (
            <div
              key={it.id}
              data-testid="initiative-leaderboard-row"
              data-rank={it.rank}
              className={cn("row", GRID)}
            >
              <span
                data-testid="initiative-leaderboard-rank"
                className="mono font-bold text-(length:--step--1) text-(--ink-3)"
              >
                {rank}
              </span>
              <div className="min-w-0">
                <div className="truncate text-(length:--step--1) font-medium text-(--ink-1)">
                  {it.title}
                </div>
                {it.teamLabel && <div className="eyebrow mt-1 truncate">{it.teamLabel}</div>}
              </div>
              <span data-testid="initiative-leaderboard-status" className={`stamp ${tone.stamp}`}>
                {it.status.toUpperCase().replace(/_/g, " ")}
              </span>
              <div className="min-w-0 col-start-2 col-span-2 md:col-start-auto md:col-span-1">
                <div className="caption mono mb-1 flex flex-wrap justify-between gap-x-2 text-(length:--step--1)">
                  <span>{progress}%</span>
                  <span
                    data-testid="initiative-leaderboard-momentum"
                    className={momentumPositive ? "text-(--steady)" : "text-(--drift)"}
                  >
                    {momentumPositive ? "+" : ""}
                    {momentum} mom.
                  </span>
                </div>
                <div
                  className="bar"
                  role="progressbar"
                  aria-label={`${it.title} progress`}
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <i
                    data-testid="initiative-leaderboard-progress-fill"
                    className={tone.fill}
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
