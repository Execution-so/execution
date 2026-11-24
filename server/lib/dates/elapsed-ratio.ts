/**
 * How far through a time period we are, as a ratio in [0, 1].
 *
 * Extracted from five sites that all duplicated
 * `clamp01((now - start) / (end - start))`: server/storage.ts
 * (computeAutoStatus), server/lib/pace/kr-detail-narrative/context-builder.ts,
 * server/routes/plans.ts (enrichKrFull), server/routes/pulse.ts (inline KR
 * status derivation), and server/lib/control-plane/priorities.ts
 * (computePriorityScore). See backlog.md "shared elapsed ratio" item.
 *
 * Degenerate period (end <= start): every current caller guards this case
 * itself before calling (it skips the time-based logic entirely rather than
 * asking for a ratio), so this branch is not exercised by any migrated site
 * today. It is kept here for future callers: a zero-or-negative-length
 * period reads as already over, so it returns 1.
 */
export function elapsedRatio(start: Date, end: Date, now: Date): number {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (endMs <= startMs) return 1;
  return Math.max(0, Math.min(1, (now.getTime() - startMs) / (endMs - startMs)));
}
