import { cn } from "@/lib/utils";
import { PaceAuthorTag } from "@/components/pace/PaceAuthorTag";
import type { CardFrame } from "./card-frame";

/**
 * StrategyCommitLogCard - the dashboard "narrative footer" that lists recent
 * strategy commits (plan changes, KR updates, decisions). Each entry is a
 * git-log-style line: SHA, author, when, diff, then the title.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 872-930. Data-driven; original used hardcoded fixture rows.
 *
 * Re-themed on the editorial kit (DESIGN.md 0.5): the frame is `.card` (or
 * nothing when `frame="none"`, the Momentum case), the header is a
 * `.rulehead` with a real h2, a `.caption` subtitle and the Open Strategy
 * Graph `.btn-line` in its `.actions`, each commit is a `.row`, the sha is
 * an accent `.stamp`. No inline style at all (DESIGN.md 0.6); the Settings
 * density pref no longer reaches this card.
 *
 * When `commit.author.isPace === true` the <PaceAuthorTag /> stands in for
 * the author name (the tag already reads "Pace"; ruling 2026-09-05), so
 * AI-authored commits are visually obvious without saying Pace twice.
 *
 * Empty state: when `commits.length === 0` we show "No strategy commits yet"
 * inside the body so the surface always has shape.
 */

export interface StrategyCommit {
  id: string;
  sha: string;
  when: string;
  author: { id: string; name: string; isPace: boolean };
  title: string;
  diff: string;
}

export interface StrategyCommitLogCardProps {
  commits: StrategyCommit[];
  onSeeAll?: () => void;
  className?: string;
  frame?: CardFrame;
}

const EMPTY_COPY =
  "No strategy commits yet. Approve a draft plan or capture a decision to start the log.";

export function StrategyCommitLogCard({
  commits,
  onSeeAll,
  className,
  frame = "card",
}: StrategyCommitLogCardProps) {
  return (
    <section
      data-testid="strategy-commit-log-card"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="strategy-commit-log-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="strategy-commit-log-title">Strategy commits</h2>
        <span className="caption">changes to plans, KRs and decisions</span>
        {onSeeAll && commits.length > 0 && (
          <div className="actions">
            <button
              type="button"
              data-testid="strategy-commit-log-see-all"
              className="btn btn-line btn-sm"
              onClick={onSeeAll}
            >
              Open Strategy Graph
            </button>
          </div>
        )}
      </div>

      {commits.length === 0 ? (
        <p data-testid="strategy-commit-log-empty" className="caption px-4 py-6 text-center">
          {EMPTY_COPY}
        </p>
      ) : (
        commits.map((c) => (
          <div key={c.id} data-testid="strategy-commit-row" className="row items-start">
            <span
              data-testid="strategy-commit-sha"
              className="stamp stamp-accent normal-case tracking-normal"
            >
              {c.sha}
            </span>
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                {c.author.isPace ? (
                  <PaceAuthorTag />
                ) : (
                  <span className="text-(length:--step--1) font-medium text-(--ink-2)">
                    {c.author.name}
                  </span>
                )}
                <span className="dot bg-(--ink-4)" aria-hidden="true" />
                <span className="caption">{c.when}</span>
                <span
                  data-testid="strategy-commit-diff"
                  className="caption mono ml-auto whitespace-nowrap text-(length:--step--1) text-(--steady)"
                >
                  {c.diff}
                </span>
              </div>
              <div className="text-(length:--step--1) text-(--ink-2)">{c.title}</div>
            </div>
          </div>
        ))
      )}
    </section>
  );
}
