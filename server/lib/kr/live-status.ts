import { elapsedRatio } from "../dates/elapsed-ratio";

// Pure, no I/O. Lives outside storage.ts so tests that mock storage keep the real rule.

// Calculate progress for a key result
export function calculateKRProgress(
  baseline: number,
  target: number,
  current: number
): number {
  if (target === baseline) return current >= target ? 100 : 0;
  const progress = ((current - baseline) / (target - baseline)) * 100;
  return Math.min(100, Math.max(0, progress));
}

type NumLike = string | number | null | undefined;
const num = (v: NumLike) => parseFloat(String(v ?? "0")) || 0;

/**
 * The KR status every reader shows: the UI's plan routes, Pace's KR map and
 * Pace's read tools. The stored key_results.status is written at check-in
 * time and goes stale as the plan period runs, so it is re-derived on read
 * (CLAUDE.md "KR Auto-Status"). The stored value is kept only when the KR has
 * not started, or when the plan has no usable period.
 */
export function liveKrStatus(
  kr: KrValues,
  planStart: string | Date | null | undefined,
  planEnd: string | Date | null | undefined,
  now: Date = new Date(),
): string {
  return liveKrStatusWithBasis(kr, planStart, planEnd, now).status;
}

type KrValues = { baseline: NumLike; target: NumLike; currentValue: NumLike; status: string | null };

/** liveKrStatus plus one sentence on why, so Pace can explain the status instead of guessing. */
export function liveKrStatusWithBasis(
  kr: KrValues,
  planStart: string | Date | null | undefined,
  planEnd: string | Date | null | undefined,
  now: Date = new Date(),
): { status: string; basis: string } {
  const stored = kr.status || "not_started";
  const progress = calculateKRProgress(num(kr.baseline), num(kr.target), num(kr.currentValue));
  if (progress >= 100) return { status: "achieved", basis: "The current value has reached the target." };
  if (progress <= 0 && stored === "not_started") {
    return { status: "not_started", basis: "No progress from the baseline yet." };
  }
  const start = planStart ? new Date(planStart) : null;
  const end = planEnd ? new Date(planEnd) : null;
  if (!start || !end || end.getTime() <= start.getTime()) {
    return { status: stored, basis: "The plan has no usable period, so this is the status saved at the last check-in." };
  }

  const elapsed = elapsedRatio(start, end, now);
  const p = progress / 100;
  const status = p >= elapsed ? "on_track" : p >= elapsed * 0.7 ? "at_risk" : "behind";
  const pct = (x: number) => Math.round(x * 100);
  return {
    status,
    basis:
      `${pct(p)}% of the way from baseline to target with ${pct(elapsed)}% of the plan period gone. ` +
      `On track needs at least ${pct(elapsed)}%, at risk at least ${pct(elapsed * 0.7)}%, below that is behind.`,
  };
}
