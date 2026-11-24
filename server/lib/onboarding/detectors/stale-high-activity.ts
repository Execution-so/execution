// server/lib/onboarding/detectors/stale-high-activity.ts
// Detector: projects with high activity volume but nothing closed in the window.
// Pure: numbers come ONLY from the bundle; now = bundle.now (never read the clock).

import type { WorkspaceReadBundle } from "../signal-reads";
import type { CandidateSignal } from "./types";

export interface StaleHighActivityOpts {
  /** Look-back window in days. */
  windowDays: number;
  /** Minimum number of active (in-window) issues before flagging a project. */
  minActivity: number;
  /**
   * When provided, only consider ok sources whose name is in this list.
   * Use to exclude sources whose readers cannot provide closed-item data.
   * (A source that tried and could not says so itself: closedItemsRead.)
   * When omitted, all ok sources are considered (legacy behavior).
   */
  sources?: string[];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Detects a drift condition when a project has significant recent activity but
 * nothing has been closed in the look-back window. Suggests "busy but not
 * shipping" teams.
 *
 * Returns one CandidateSignal per flagged project (sorted by activeCount desc).
 * Returns [] when no project meets the criteria.
 */
export function detectStaleHighActivity(
  bundle: WorkspaceReadBundle,
  opts: StaleHighActivityOpts,
): CandidateSignal[] {
  const { windowDays, minActivity, sources: allowedSources } = opts;
  const nowMs = bundle.now.getTime();
  const windowMs = windowDays * 86_400_000;

  // projectId → { activeCount, closedCount, sources, name }
  const groups = new Map<string, { activeCount: number; closedCount: number; sources: Set<string>; name?: string }>();

  for (const src of Object.values(bundle.sources)) {
    if (src.read !== "ok" || !src.issues) continue;
    // When a source allow-list is provided, skip sources not in the list.
    // This is used to exclude sources that cannot provide closed-item data.
    if (allowedSources !== undefined && !allowedSources.includes(src.source)) continue;
    // A source whose closed items were not read in full (a failed or capped
    // read) cannot back a "0 closed" claim: leave it out, never count it as 0.
    if (src.closedItemsRead === false) continue;

    for (const issue of src.issues) {
      // Skip issues without a project grouping
      if (issue.projectId === null) continue;

      // Determine if the issue falls within the look-back window
      const updatedMs = new Date(issue.updatedAt).getTime();
      if (isNaN(updatedMs)) continue; // guard invalid dates
      if (updatedMs > nowMs) continue; // future-dated (clock skew / tz bug) — skip
      if (nowMs - updatedMs > windowMs) continue; // too old — outside window

      let group = groups.get(issue.projectId);
      if (!group) {
        group = { activeCount: 0, closedCount: 0, sources: new Set() };
        groups.set(issue.projectId, group);
      }
      group.activeCount++;
      if (issue.closedOrMerged) group.closedCount++;
      group.sources.add(src.source);
      if (!group.name && issue.projectName) group.name = issue.projectName;
    }
  }

  const signals: CandidateSignal[] = [];

  for (const entry of Array.from(groups.entries())) {
    const activeCount = entry[1].activeCount;
    const closedCount = entry[1].closedCount;
    const sources = entry[1].sources;
    const name = entry[1].name;

    // Flag only when active enough AND nothing closed
    if (activeCount < minActivity || closedCount > 0) continue;

    const confidence = activeCount >= minActivity * 2 ? 0.7 : 0.6;
    const severity = clamp(activeCount / 20, 0, 1);

    signals.push({
      detector: "staleHighActivity",
      type: "drift",
      sources: Array.from(sources),
      facts: [
        { label: "activeCount", value: activeCount, unit: "items" },
        { label: "closedCount", value: closedCount, unit: "items" },
        { label: "windowDays", value: windowDays, unit: "days" },
      ],
      computedClaim: `${activeCount} items active, ${closedCount} closed in ${windowDays} days`,
      confidence,
      severity,
      ...(name ? { subject: name } : {}),
    });
  }

  // Sort by activeCount descending (worst-first)
  signals.sort((a, b) => {
    const aActive = a.facts.find((f) => f.label === "activeCount")?.value ?? 0;
    const bActive = b.facts.find((f) => f.label === "activeCount")?.value ?? 0;
    return bActive - aActive;
  });

  return signals;
}
