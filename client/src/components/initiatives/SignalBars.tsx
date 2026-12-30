import type { DriftBreakdown } from "@/hooks/use-drift-radar";
import { driftCopy, signalKeys } from "@/lib/copy/drift";

// Older saved findings used a different definition for each of these signals.
const legacy = { goal: "Quiet time", execution: "Execution", momentum: "Momentum", ownerEngagement: "Last edit", focus: "Focus" };

export function SignalBars({ breakdown }: { breakdown: DriftBreakdown }) {
  return (
    <dl aria-label="Drift signals out of 100" className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
      {signalKeys.map((key) => {
        const value = breakdown[key];
        const label = breakdown.version === 2 ? driftCopy.signals[key].label : legacy[key];
        return (
          <div key={key} className="contents">
            <dt className="text-(--ink-2)">{label}</dt>
            {typeof value === "number" ? (
              <dd className="flex min-w-0 items-center gap-2">
                <span className="bar flex-1" aria-hidden="true">
                  <i className={value >= 70 ? "drift" : value >= 40 ? "caution" : ""} style={{ width: `${value}%` }} />
                </span>
                <span className="w-10 text-right font-mono tabular-nums">{value}</span>
              </dd>
            ) : (
              <dd className="text-right text-(--ink-3)">{key === "momentum" ? "No baseline" : key === "execution" ? "No linked KR" : "Unavailable"}</dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}
