// server/lib/onboarding/detectors/unowned-work.ts
// Detector: in-flight issues with no assignee.
// Pure: numbers come ONLY from the bundle; now = bundle.now (never read the clock).

import type { WorkspaceReadBundle } from "../signal-reads";
import type { CandidateSignal } from "./types";

export interface UnownedWorkOpts {
  /** Source names to examine (must be present in bundle.sources with read==="ok"). */
  sources: string[];
}

/**
 * Detects a drift condition when a meaningful fraction of in-flight issues have
 * no assignee. Returns [] when there is nothing to claim (no in-flight issues,
 * or all are assigned).
 *
 * Self-computes its own denominator from the bundle — does NOT depend on a sampler.
 */
export function detectUnownedWork(
  bundle: WorkspaceReadBundle,
  opts: UnownedWorkOpts,
): CandidateSignal[] {
  const contributingSources: string[] = [];
  let denominator = 0; // total in-flight issues
  let count = 0;       // in-flight issues with assignee === null

  for (const name of opts.sources) {
    const src = bundle.sources[name];
    if (!src || src.read !== "ok" || !src.issues) continue;

    for (const issue of src.issues) {
      if (issue.closedOrMerged) continue; // only in-flight
      denominator++;
      if (issue.assignee === null) count++;
    }

    if (src.issues.some((i) => !i.closedOrMerged)) {
      contributingSources.push(name);
    }
  }

  // Fail-closed: nothing to claim
  if (denominator === 0 || count === 0) return [];

  const fraction = Math.round((count / denominator) * 100);
  const confidence = denominator >= 5 ? 0.7 : 0.5;
  const severity = count / denominator; // 0..1

  return [
    {
      detector: "unownedWork",
      type: "drift",
      sources: contributingSources,
      facts: [
        { label: "count", value: count, unit: "issues" },
        { label: "denominator", value: denominator, unit: "issues" },
        { label: "fraction", value: fraction, unit: "percent" },
      ],
      computedClaim: `${count} of ${denominator} in-flight issues have no owner`,
      confidence,
      severity,
    },
  ];
}
