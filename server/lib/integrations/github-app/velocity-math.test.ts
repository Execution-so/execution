/**
 * Tests for computeVelocity (spec §8 / §9.2)
 *
 * Fixed now: 2026-05-24T00:00:00Z — all tests are deterministic.
 */

import { describe, it, expect } from "vitest";
import { computeVelocity, type VelocityMetrics } from "./velocity-math";

// Fixed reference point so tests are deterministic.
const NOW = new Date("2026-05-24T00:00:00Z");

// Helper: returns a Date that is `days` days before NOW.
function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

// Helper: returns a Date that is `hours` hours before NOW.
function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * 60 * 60 * 1000);
}

describe("computeVelocity", () => {
  // ── 1. Empty input ──────────────────────────────────────────────────────────
  it("returns all-zero metrics with avgPrMergeHours null on empty input", () => {
    const result = computeVelocity([], [], 30, NOW);
    expect(result).toEqual<VelocityMetrics>({
      commitsInWindow: 0,
      prsOpenedInWindow: 0,
      prsMergedInWindow: 0,
      avgPrMergeHours: null,
      openPrCount: 0,
      stalePrCount: 0,
    });
  });

  // ── 2. Only open PRs (no merges in window) ──────────────────────────────────
  it("counts open PRs and returns null avgPrMergeHours when no merges in window", () => {
    const prs = [
      {
        createdAt: daysAgo(5),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(1), // recently active — not stale
      },
      {
        createdAt: daysAgo(3),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(2), // recently active — not stale
      },
    ];
    const result = computeVelocity(prs, [], 30, NOW);
    expect(result.openPrCount).toBe(2);
    expect(result.stalePrCount).toBe(0);
    expect(result.prsMergedInWindow).toBe(0);
    expect(result.avgPrMergeHours).toBeNull();
    expect(result.prsOpenedInWindow).toBe(2);
  });

  // ── 3. Only merged PRs ──────────────────────────────────────────────────────
  it("computes prsMergedInWindow and avgPrMergeHours for merged PRs", () => {
    // PR merged 2 days ago, took 4 days to merge (created 6 days ago).
    // PR merged 1 day ago, took 2 days to merge (created 3 days ago).
    const prs = [
      {
        createdAt: daysAgo(6),
        mergedAt: daysAgo(2),
        state: "closed",
        updatedAt: daysAgo(2),
      },
      {
        createdAt: daysAgo(3),
        mergedAt: daysAgo(1),
        state: "closed",
        updatedAt: daysAgo(1),
      },
    ];
    const result = computeVelocity(prs, [], 30, NOW);
    expect(result.prsMergedInWindow).toBe(2);
    // PR 1: 4 days = 96 h. PR 2: 2 days = 48 h. Mean = 72 h.
    expect(result.avgPrMergeHours).toBeCloseTo(72, 5);
    expect(result.openPrCount).toBe(0);
  });

  // ── 4. Boundary rule: exactly windowDays ago is INCLUSIVE ──────────────────
  it("treats timestamps exactly windowDays ago as in-window (inclusive boundary)", () => {
    const WINDOW = 7;
    // Commit committed exactly 7 days ago (on the boundary).
    const boundaryCommit = { committedAt: daysAgo(WINDOW) };
    // PR created exactly 7 days ago.
    const boundaryPr = {
      createdAt: daysAgo(WINDOW),
      mergedAt: daysAgo(WINDOW),
      state: "closed",
      updatedAt: daysAgo(WINDOW),
    };
    // One moment outside the window.
    const outsideCommit = {
      committedAt: new Date(daysAgo(WINDOW).getTime() - 1),
    };
    const outsidePr = {
      createdAt: new Date(daysAgo(WINDOW).getTime() - 1),
      mergedAt: new Date(daysAgo(WINDOW).getTime() - 1),
      state: "closed",
      updatedAt: new Date(daysAgo(WINDOW).getTime() - 1),
    };

    const result = computeVelocity(
      [boundaryPr, outsidePr],
      [boundaryCommit, outsideCommit],
      WINDOW,
      NOW,
    );

    // Boundary item is in-window; outside item is not.
    expect(result.commitsInWindow).toBe(1);
    expect(result.prsOpenedInWindow).toBe(1);
    expect(result.prsMergedInWindow).toBe(1);
  });

  // ── 5. All-stale open PRs ──────────────────────────────────────────────────
  it("marks all open PRs as stale when updatedAt > 7 days ago", () => {
    const prs = [
      {
        createdAt: daysAgo(30),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(10), // 10 days ago > 7-day stale threshold
      },
      {
        createdAt: daysAgo(20),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(8), // 8 days ago > 7-day stale threshold
      },
    ];
    const result = computeVelocity(prs, [], 30, NOW);
    expect(result.openPrCount).toBe(2);
    expect(result.stalePrCount).toBe(2);
  });

  // ── 6. Mixed: some stale, some fresh open PRs ──────────────────────────────
  it("counts only stale open PRs when some are recently updated", () => {
    const prs = [
      {
        createdAt: daysAgo(20),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(8), // stale
      },
      {
        createdAt: daysAgo(5),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(3), // fresh — not stale
      },
      {
        createdAt: daysAgo(15),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(1), // fresh — not stale
      },
    ];
    const result = computeVelocity(prs, [], 30, NOW);
    expect(result.openPrCount).toBe(3);
    expect(result.stalePrCount).toBe(1);
  });

  // ── 7. avgPrMergeHours is null when no merges in window (even if merged PRs
  //      exist OUTSIDE the window) ────────────────────────────────────────────
  it("returns avgPrMergeHours null when all merges are outside the window", () => {
    const WINDOW = 7;
    // PR merged 10 days ago — outside the 7-day window.
    const prs = [
      {
        createdAt: daysAgo(20),
        mergedAt: daysAgo(10), // outside window
        state: "closed",
        updatedAt: daysAgo(10),
      },
    ];
    const result = computeVelocity(prs, [], WINDOW, NOW);
    expect(result.prsMergedInWindow).toBe(0);
    expect(result.avgPrMergeHours).toBeNull(); // must be null, NOT 0 or NaN
  });

  // ── 8. Open-vs-merge window independence ──────────────────────────────────
  it("counts a PR in prsOpenedInWindow but not prsMergedInWindow if opened inside / merged outside", () => {
    const WINDOW = 7;
    // Opened 3 days ago (inside window), merged 10 days ago (outside window — contrived).
    // In practice this won't happen for real PRs, but we want to pin independence.
    const prs = [
      {
        createdAt: daysAgo(3), // inside window
        mergedAt: daysAgo(10), // outside window
        state: "closed",
        updatedAt: daysAgo(10),
      },
    ];
    const result = computeVelocity(prs, [], WINDOW, NOW);
    expect(result.prsOpenedInWindow).toBe(1);
    expect(result.prsMergedInWindow).toBe(0);
    expect(result.avgPrMergeHours).toBeNull();
  });

  // ── 9. Staleness threshold is fixed 7 days, NOT windowDays ────────────────
  it("uses fixed 7-day stale threshold regardless of windowDays", () => {
    // windowDays = 30, but stale threshold must still be 7 days.
    // PR updated 6 days ago: NOT stale (within 7-day stale threshold).
    // PR updated 8 days ago: stale (beyond 7-day stale threshold).
    const prs = [
      {
        createdAt: daysAgo(20),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(6), // not stale
      },
      {
        createdAt: daysAgo(25),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(8), // stale
      },
    ];
    const result = computeVelocity(prs, [], 30, NOW);
    expect(result.stalePrCount).toBe(1);
    // Verify: if windowDays were used as stale threshold (30), neither would be stale.
    // The fact that we see stalePrCount=1 proves the 7-day constant is in use.
  });

  // ── 10. Commits counted independently from PRs ─────────────────────────────
  it("counts commits in window independently from PR counts", () => {
    const commits = [
      { committedAt: daysAgo(2) }, // in window
      { committedAt: daysAgo(5) }, // in window
      { committedAt: daysAgo(15) }, // outside 7-day window
    ];
    const result = computeVelocity([], commits, 7, NOW);
    expect(result.commitsInWindow).toBe(2);
    expect(result.prsOpenedInWindow).toBe(0);
  });

  // ── 11. Stale boundary pin: exactly-7-days-ago is NOT stale (strict <) ──────
  it("treats updatedAt exactly at the 7-day cutoff as NOT stale (strict less-than)", () => {
    const prs = [
      {
        createdAt: daysAgo(20),
        mergedAt: null,
        state: "open",
        updatedAt: daysAgo(7), // exactly at cutoff — NOT stale per strict <
      },
      {
        createdAt: daysAgo(20),
        mergedAt: null,
        state: "open",
        updatedAt: new Date(daysAgo(7).getTime() - 1), // 1ms past cutoff — IS stale
      },
    ];
    const result = computeVelocity(prs, [], 30, NOW);
    expect(result.stalePrCount).toBe(1);
  });
});
