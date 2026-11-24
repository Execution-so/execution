/**
 * velocity-math.ts — Pure velocity metrics computed over arrays of PRs and commits.
 *
 * This module is STANDALONE. It does NOT import from shipping-pulse.ts (which
 * operates on the strategyEvents webhook table and powers the proactive monitor).
 * Coupling to that module would risk regressing the monitor; this function works
 * on live-fetched arrays passed by the caller.
 *
 * ## §17.6 Caller Contract
 *
 * `openPrCount`, `stalePrCount`, and `avgPrMergeHours` are only correct when the
 * CALLER passes the **complete** open-PR set and the windowed merged-PR set —
 * NOT a display-capped 20/50-row slice. This function trusts its inputs; accuracy
 * is the caller's responsibility.
 *
 * - Pass the full paginated open-PR set for `openPrCount` and `stalePrCount`.
 * - Pass the full paginated merged-PR set for `prsMergedInWindow` and
 *   `avgPrMergeHours`.
 * - The display-capped arrays (e.g., `recentPrs`, `recentCommits`) are for the
 *   human-readable lists in the response body ONLY — never pass those here.
 *
 * A future handler author who passes a capped array here will silently get wrong
 * counts. Read this comment first.
 */

/** Number of days of inactivity after which an open PR is considered stale. FIXED per spec §5.3. */
const STALE_PR_DAYS = 7;

/** Milliseconds in one day. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Milliseconds in one hour. */
const MS_PER_HOUR = 60 * 60 * 1000;

export interface VelocityMetrics {
  /** Number of commits whose committedAt falls within the [now - windowDays, now] window. */
  commitsInWindow: number;
  /** Number of PRs whose createdAt falls within the [now - windowDays, now] window. */
  prsOpenedInWindow: number;
  /** Number of PRs whose mergedAt is non-null AND falls within the window. */
  prsMergedInWindow: number;
  /**
   * Mean time from createdAt to mergedAt in hours, over PRs merged within the window.
   * null when zero PRs were merged in the window (never 0 or NaN).
   */
  avgPrMergeHours: number | null;
  /** Count of all PRs with state === "open", regardless of window. */
  openPrCount: number;
  /**
   * Count of open PRs whose updatedAt is older than STALE_PR_DAYS (7) days before now.
   * This threshold is FIXED and independent of windowDays.
   */
  stalePrCount: number;
}

/**
 * Compute GitHub velocity metrics over pre-fetched arrays of PRs and commits.
 *
 * **Window boundary rule:** inclusive on both ends — a timestamp exactly
 * `windowDays` days before `now` is counted as in-window.
 *
 * **Staleness:** `stalePrCount` uses a fixed 7-day threshold (STALE_PR_DAYS),
 * NOT `windowDays`. An open PR is stale when `updatedAt < now - 7 days`.
 *
 * @param prs     Array of PR records to analyse. Must be the COMPLETE set —
 *                see §17.6 caller contract in the module doc comment.
 * @param commits Array of commit records to analyse.
 * @param windowDays Number of days defining the look-back window.
 * @param now     Reference timestamp; defaults to current time. Injected for
 *                deterministic testing — do NOT call new Date() inside this fn.
 */
export function computeVelocity(
  prs: Array<{
    createdAt: Date;
    mergedAt: Date | null;
    state: string;
    updatedAt: Date;
  }>,
  commits: Array<{ committedAt: Date }>,
  windowDays: number,
  now: Date = new Date(),
): VelocityMetrics {
  // Window start: inclusive — timestamps at exactly this moment count as in-window.
  const windowStart = new Date(now.getTime() - windowDays * MS_PER_DAY);

  // Staleness cutoff: fixed at 7 days regardless of windowDays.
  const staleCutoff = new Date(now.getTime() - STALE_PR_DAYS * MS_PER_DAY);

  // ── Commits ─────────────────────────────────────────────────────────────────
  const commitsInWindow = commits.filter(
    (c) => c.committedAt >= windowStart && c.committedAt <= now,
  ).length;

  // ── PR window counts ─────────────────────────────────────────────────────────
  const prsOpenedInWindow = prs.filter(
    (pr) => pr.createdAt >= windowStart && pr.createdAt <= now,
  ).length;

  const mergedInWindow = prs.filter(
    (pr) =>
      pr.mergedAt !== null &&
      pr.mergedAt >= windowStart &&
      pr.mergedAt <= now,
  );

  const prsMergedInWindow = mergedInWindow.length;

  // ── Average merge time ───────────────────────────────────────────────────────
  let avgPrMergeHours: number | null = null;
  if (prsMergedInWindow > 0) {
    const totalHours = mergedInWindow.reduce((sum, pr) => {
      // pr.mergedAt is guaranteed non-null here (filtered above).
      const mergeMs = pr.mergedAt!.getTime() - pr.createdAt.getTime();
      return sum + mergeMs / MS_PER_HOUR;
    }, 0);
    avgPrMergeHours = totalHours / prsMergedInWindow;
  }

  // ── Open PR counts ───────────────────────────────────────────────────────────
  const openPrs = prs.filter((pr) => pr.state === "open");
  const openPrCount = openPrs.length;

  // Stale = open AND no activity in the last STALE_PR_DAYS days.
  const stalePrCount = openPrs.filter((pr) => pr.updatedAt < staleCutoff).length;

  return {
    commitsInWindow,
    prsOpenedInWindow,
    prsMergedInWindow,
    avgPrMergeHours,
    openPrCount,
    stalePrCount,
  };
}
