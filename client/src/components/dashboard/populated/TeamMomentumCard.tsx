import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { momentumCopy } from "@/lib/copy";
import type { CardFrame } from "./card-frame";

/**
 * TeamMomentumCard - per-team momentum strip with mini sparklines.
 *
 * Each row shows: the team colour dot, team name + sub-line ("4/6 KRs on
 * track"), a 7-day sparkline when there are at least two points (Momentum
 * passes one value, so it draws nothing there), the numeric score and the
 * delta (+12 / -3) in steady or drift ink.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 485-539. Pure presentational.
 *
 * Re-themed on the editorial kit (DESIGN.md 0.5): the frame is `.card` (or
 * nothing when `frame="none"`, the Momentum case), the header is a
 * `.rulehead` with a real h2 and the range `.caption`, each team is a
 * `.row`. The only inline style is the user-picked team colour on the
 * `.dot` (a CSS variable cannot stand in for user data, same as the
 * TeamSwitcher dot); a team without a colour gets the accent dot.
 *
 * Empty state: a Pace-voice line plus a `.btn-line` CTA to /dashboard/team.
 */

export interface TeamMomentumTeam {
  name: string;
  color: string | null;
  score: number;
  trend: string; // "+12" or "-3"
  sub: string;
  spark: number[];
}

export interface TeamMomentumCardProps {
  teams: TeamMomentumTeam[];
  className?: string;
  frame?: CardFrame;
}

function sparkPath(values: number[]): string {
  if (values.length < 2) return "";
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = Math.max(1, max - min);
  return values
    .map((v, i) => {
      const x = i * (60 / (values.length - 1));
      const y = 20 - ((v - min) / range) * 16;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

export function TeamMomentumCard({ teams, className, frame = "card" }: TeamMomentumCardProps) {
  const copy = momentumCopy.teamMomentum;

  return (
    <section
      data-testid="team-momentum-card"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="team-momentum-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="team-momentum-title">{copy.cardTitle}</h2>
        <span className="caption mono">{copy.range}</span>
      </div>

      {teams.length === 0 ? (
        <div data-testid="team-momentum-empty" className="px-4 py-6 text-center">
          <p className="caption">{copy.empty}</p>
          <Link asChild href="/dashboard/team">
            <a
              href="/dashboard/team"
              data-testid="team-momentum-empty-link"
              className="btn btn-line btn-sm mt-3"
            >
              {copy.cta}
            </a>
          </Link>
        </div>
      ) : (
        teams.map((t, i) => {
          const path = sparkPath(t.spark);
          const trendUp = t.trend.startsWith("+");
          return (
            <div key={`${t.name}-${i}`} data-testid="team-momentum-row" className="row">
              <span
                data-testid="team-momentum-dot"
                className={cn("dot", !t.color && "bg-(--ed-accent)")}
                style={t.color ? { background: t.color } : undefined}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-(length:--step--1) font-medium text-(--ink-2)">
                  {t.name}
                </div>
                <div className="caption">{t.sub}</div>
              </div>
              {path && (
                <svg
                  data-testid="team-momentum-spark"
                  width={60}
                  height={22}
                  viewBox="0 0 60 22"
                  className={cn("shrink-0", trendUp ? "stroke-(--steady)" : "stroke-(--drift)")}
                  aria-hidden="true"
                >
                  <path
                    d={path}
                    fill="none"
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span
                data-testid="team-momentum-score"
                className="mono min-w-[30px] text-right font-semibold text-(--ink-1)"
              >
                {t.score}
              </span>
              <span
                data-testid="team-momentum-trend"
                className={cn(
                  "mono min-w-[28px] text-right text-(length:--step--1)",
                  trendUp ? "text-(--steady)" : "text-(--drift)",
                )}
              >
                {t.trend}
              </span>
            </div>
          );
        })
      )}
    </section>
  );
}
