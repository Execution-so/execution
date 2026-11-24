// server/lib/onboarding/detectors/goal-pace.ts
// Detector: ratio of current metric value to a stated absolute goal target.
// Pure: numbers come ONLY from the bundle; now = bundle.now (never read the clock).

import type { WorkspaceReadBundle, ScalarMetric } from "../signal-reads";
import type { ParsedGoal } from "../goal-interpret";
import type { CandidateSignal, SignalType } from "./types";

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Detects progress (or lack thereof) toward a stated absolute metric goal.
 * Fails closed: if the matched metric is absent from any ok source, the goal is
 * silently skipped (no signal emitted).
 *
 * Returns one CandidateSignal per matched goal.
 */
export function detectGoalPace(
  bundle: WorkspaceReadBundle,
  goals: ParsedGoal[],
): CandidateSignal[] {
  const signals: CandidateSignal[] = [];

  for (const goal of goals) {
    // Guard: avoid div-by-zero
    if (goal.targetValue <= 0) continue;

    // Collect ALL metrics matching goal.matchedMetric across ok sources, then pick
    // the highest-priority one (deterministic=100 beats agentic=50). An unstamped
    // metric (legacy deterministic, no priority field) is treated as 100 for
    // back-compat. On a tie between two agentic sources, keep the first but warn.
    const matches: Array<{ metric: ScalarMetric; sourceName: string; priority: number }> = [];
    for (const src of Object.values(bundle.sources)) {
      if (src.read !== "ok" || !src.metrics) continue;
      const metric = src.metrics.find((m) => m.key === goal.matchedMetric);
      if (metric) {
        matches.push({ metric, sourceName: src.source, priority: metric.priority ?? 100 });
      }
    }

    // Fail-closed: metric not present in any ok source
    if (matches.length === 0) continue;

    matches.sort((a, b) => b.priority - a.priority);
    const top = matches[0];
    const tiedTop = matches.filter((m) => m.priority === top.priority);
    if (tiedTop.length > 1) {
      console.warn(
        `[goal-pace] metric "${goal.matchedMetric}" matched by ${tiedTop.length} sources at priority ${top.priority} ` +
          `(${tiedTop.map((m) => m.sourceName).join(", ")}); keeping "${top.sourceName}".`,
      );
    }
    const found: { metric: ScalarMetric; sourceName: string } = {
      metric: top.metric,
      sourceName: top.sourceName,
    };

    const { metric, sourceName } = found;
    // Fail-closed: a non-finite metric value (NaN/Inf from a type-unsafe API
    // boundary) would produce a NaN severity that destabilizes ranking.
    if (!Number.isFinite(metric.value)) continue;
    const pctOfTarget = Math.round((metric.value / goal.targetValue) * 100);

    // Determine type and severity
    let type: SignalType;
    let severity: number;

    if (goal.direction === "increase") {
      type = pctOfTarget >= 100 ? "head_start" : "signal";
      // Further from target = more severe; clamp to [0,1]
      severity = clamp((100 - pctOfTarget) / 100, 0, 1);
    } else {
      // decrease direction: at/under target = achieved (head_start)
      type = metric.value <= goal.targetValue ? "head_start" : "signal";
      // Over target (bad for decrease) = severe; clamp to [0,1]
      severity = clamp(metric.value / goal.targetValue - 1, 0, 1);
    }

    signals.push({
      detector: "goalPace",
      type,
      sources: [sourceName],
      facts: [
        { label: "current", value: metric.value, unit: metric.unit },
        { label: "target", value: goal.targetValue, unit: goal.unit },
        { label: "pctOfTarget", value: pctOfTarget, unit: "percent" },
      ],
      computedClaim: `${goal.matchedMetric} is ${metric.value} ${metric.unit} — ${pctOfTarget}% of the ${goal.targetValue} ${goal.unit} target`,
      confidence: 0.8, // deterministic exact match — high
      severity,
    });
  }

  return signals;
}
