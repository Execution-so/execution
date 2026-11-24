// server/lib/onboarding/detectors/registry.ts
// Detector registry: ranking + capping + head_start guarantee.
// Pure: no I/O, no clock reads.

import type { CandidateSignal } from "./types";

export interface RankOpts {
  /** Maximum number of candidates to return. */
  cap: number;
}

/**
 * Rank a set of candidate signals by severity * confidence (descending) and
 * return at most `cap` signals.
 *
 * head_start guarantee: if at least one head_start candidate exists but the
 * top-cap slice contains none, the lowest-ranked item in the slice is replaced
 * by the highest-ranked head_start candidate outside the slice.
 *
 * Does NOT mutate the input array.
 */
export function rankCandidates(
  cands: CandidateSignal[],
  opts: RankOpts,
): CandidateSignal[] {
  // Sort a copy by severity * confidence descending
  const sorted = [...cands].sort(
    (a, b) => b.severity * b.confidence - a.severity * a.confidence,
  );

  // Take up to cap
  const slice = sorted.slice(0, opts.cap);

  // head_start guarantee: if the cap slice contains no head_start but one exists
  // outside the slice, promote the highest-ranked such head_start into the slice,
  // replacing the lowest-ranked item. Any head_start inside the slice would
  // already have set sliceHasHeadStart, so the best out-of-slice head_start is
  // simply the first one in `sorted` past the cap. The cap takes precedence: a
  // zero-length slice (cap === 0) stays empty — never grows past the cap.
  const sliceHasHeadStart = slice.some((c) => c.type === "head_start");
  if (slice.length > 0 && !sliceHasHeadStart) {
    const best = sorted.slice(opts.cap).find((c) => c.type === "head_start");
    if (best) {
      slice[slice.length - 1] = best;
    }
  }

  return slice;
}

