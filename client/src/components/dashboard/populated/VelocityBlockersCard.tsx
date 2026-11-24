import { cn } from "@/lib/utils";
import type { CardFrame } from "./card-frame";

/**
 * VelocityBlockersCard - populated state of the dashboard "Velocity blockers"
 * surface. Lists critical and warning blockers Pace surfaced from the
 * workspace, with a CTA per row that maps to either "Resolve" (fix the
 * blocker) or "Review" (open the at-risk KR/initiative).
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 411-481, re-themed on the editorial kit (DESIGN.md 0.5): the frame is
 * `.card` (or nothing when `frame="none"`, the Momentum case), the header is a
 * `.rulehead` with a real h2, counts and severities are `.stamp-*`, each
 * blocker is a `.row` with a `.dot`, the CTAs are `.btn-line`. No inline
 * style at all (DESIGN.md 0.6); the Settings density pref no longer reaches
 * this card, the kit `.row` rhythm is fixed.
 *
 * Empty state: when `blockers.length === 0` we render the `emptyState` copy
 * inside the card body so the surface always has shape on the dashboard.
 */

export type BlockerSeverity = "critical" | "warning";

export interface VelocityBlocker {
  sev: BlockerSeverity;
  title: string;
  meta: string;
  sub: string;
  cta: "Resolve" | "Review";
  onCtaClick: () => void;
}

export interface VelocityBlockersCardProps {
  blockers: VelocityBlocker[];
  emptyState?: string;
  onViewAll?: () => void;
  className?: string;
  frame?: CardFrame;
}

const SEV = {
  critical: { label: "CRITICAL", stamp: "stamp-drift", dot: "bg-(--drift)" },
  warning: { label: "WARNING", stamp: "stamp-caution", dot: "bg-(--caution)" },
} as const satisfies Record<BlockerSeverity, { label: string; stamp: string; dot: string }>;

export function VelocityBlockersCard({
  blockers,
  emptyState = "No active blockers. Pace is monitoring your initiatives.",
  onViewAll,
  className,
  frame = "card",
}: VelocityBlockersCardProps) {
  const criticalCount = blockers.filter((b) => b.sev === "critical").length;
  const warningCount = blockers.filter((b) => b.sev === "warning").length;

  return (
    <section
      data-testid="velocity-blockers-card"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="velocity-blockers-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="velocity-blockers-title">Velocity blockers</h2>
        {criticalCount > 0 && (
          <span data-testid="velocity-blockers-critical-count" className={`stamp ${SEV.critical.stamp}`}>
            {criticalCount} CRITICAL
          </span>
        )}
        {warningCount > 0 && (
          <span data-testid="velocity-blockers-warning-count" className={`stamp ${SEV.warning.stamp}`}>
            {warningCount} WARNING
          </span>
        )}
        {onViewAll && blockers.length > 0 && (
          <div className="actions">
            <button
              type="button"
              data-testid="velocity-blockers-view-all"
              className="btn btn-line btn-sm"
              onClick={onViewAll}
            >
              View all
            </button>
          </div>
        )}
      </div>

      {blockers.length === 0 ? (
        <p data-testid="velocity-blockers-empty" className="caption text-center px-4 py-6">
          {emptyState}
        </p>
      ) : (
        blockers.map((b, i) => {
          const sev = SEV[b.sev];
          return (
            <div
              key={`${b.title}-${i}`}
              data-testid="velocity-blocker-row"
              data-severity={b.sev}
              className="row"
            >
              <span className={`dot ${sev.dot}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                {/* The claim is a sentence: two lines (three on a phone), and on
                    a narrow row the stamp drops under it instead of squeezing it
                    to 149px. */}
                <div className="flex flex-wrap items-start gap-2">
                  <span className="min-w-0 grow basis-48 line-clamp-3 sm:line-clamp-2 text-(length:--step--1) font-medium text-(--ink-1)">
                    {b.title}
                  </span>
                  <span className={`stamp ${sev.stamp}`}>{sev.label}</span>
                </div>
                {b.sub && <div className="caption">{b.sub}</div>}
                <div className="caption mono">{b.meta}</div>
              </div>
              <button
                type="button"
                data-testid="velocity-blocker-cta"
                className="btn btn-line btn-sm"
                onClick={b.onCtaClick}
                aria-label={`${b.cta}: ${b.title}`}
              >
                {b.cta}
              </button>
            </div>
          );
        })
      )}
    </section>
  );
}
