import { updateWorkspace } from "../../storage";

export type CheckinCadence = "weekly" | "biweekly" | "monthly";

// Order does not matter here — we pick by proximity to a check-in marker, not priority.
// The weekly pattern uses a negative lookbehind so it does NOT match the "weekly" inside
// "bi-weekly".
const CADENCE_PATTERNS: Array<[RegExp, CheckinCadence]> = [
  [/bi[\s-]?weekly|fortnight|every\s+other\s+week|every\s+two\s+weeks/i, "biweekly"],
  [/monthly|every\s+month/i, "monthly"],
  [/(?<!bi[\s-]?)weekly|every\s+week/i, "weekly"],
];

/**
 * Free-text Q9 answer → check-in cadence enum. The text often conflates planning and
 * check-in cadence ("we plan monthly and check in weekly"), so we pick the cadence term
 * CLOSEST to a check-in marker. Returns null when no cadence term is present.
 */
export function normalizeCheckinCadence(
  raw: string | null | undefined,
): CheckinCadence | null {
  if (!raw) return null;
  const text = raw.toLowerCase();

  const hits: Array<{ pos: number; cadence: CheckinCadence }> = [];
  for (const [re, cadence] of CADENCE_PATTERNS) {
    const g = new RegExp(re.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = g.exec(text)) !== null) {
      hits.push({ pos: m.index, cadence });
      if (m.index === g.lastIndex) g.lastIndex++; // guard against zero-width matches
    }
  }
  if (hits.length === 0) return null;

  const ci = /check[\s-]?ins?/i.exec(text);
  if (ci) {
    const ciPos = ci.index;
    hits.sort((a, b) => Math.abs(a.pos - ciPos) - Math.abs(b.pos - ciPos));
  }
  return hits[0].cadence;
}

export type PlanningHorizon = "quarter" | "year";

// Each pattern takes the whole word ("quarterly", "planning"), so a suffix
// never counts as distance between a term and its marker.
const QUARTER_TERMS = /quarter\w*|\b90[\s-]?days?|\b(?:three|3)[\s-]months?/g;
const YEAR_TERMS = /annual\w*|year\w*|\b(?:twelve|12)[\s-]months?/g;
const PLAN_MARKERS = /plan\w*|okr\w*|goal\w*|objective\w*/g;

/**
 * Free-text Q9 answer to how long the first plan runs. The answer often names
 * a planning term and a review term in one sentence ("we plan annually and
 * review quarterly"), so the term CLOSEST to a plan, OKR or goal marker wins.
 * A year unless a quarter is clearly meant: no term, or a tie, is a year.
 */
export function planningHorizon(raw: string | null | undefined): PlanningHorizon {
  const text = (raw ?? "").toLowerCase();
  const spans = (re: RegExp) => Array.from(text.matchAll(re), (m) => [m.index, m.index + m[0].length]);
  const markers = spans(PLAN_MARKERS);
  // Characters between a term and its nearest marker. null: the term is absent.
  // Infinity: the text has no marker at all.
  const distance = (terms: number[][]) =>
    terms.length === 0
      ? null
      : Math.min(...terms.flatMap((t) => markers.map((m) => Math.max(t[0] - m[1], m[0] - t[1], 0))));

  const quarter = distance(spans(QUARTER_TERMS));
  const year = distance(spans(YEAR_TERMS));
  if (quarter === null) return "year";
  return year === null || quarter < year ? "quarter" : "year";
}

/**
 * Where a plan that starts at `start` ends: a year is 365 days on, a quarter
 * is the same day three calendar months on. In UTC, the day the plan is saved
 * under.
 */
export function planWindowEnd(start: Date, horizon: PlanningHorizon): Date {
  if (horizon === "year") return new Date(start.getTime() + 365 * 24 * 60 * 60 * 1000);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 3);
  // 30 November has no 30 February to land on, so the date rolls into March.
  // Day 0 steps back to the last day of the month that was meant.
  if (end.getUTCDate() !== start.getUTCDate()) end.setUTCDate(0);
  return end;
}

/**
 * Seed workspaces.default_checkin_cadence from the onboarding answer. GUARDED: writes only
 * when a real cadence was extracted, so a forced/empty completion never clobbers an admin's
 * later choice with "weekly". Best-effort — a failure must never break onboarding.
 */
export async function seedCheckinCadence(
  workspaceId: string,
  rawCadence: string | null | undefined,
): Promise<void> {
  const cadence = normalizeCheckinCadence(rawCadence);
  if (!cadence) return;
  try {
    await updateWorkspace(workspaceId, { defaultCheckinCadence: cadence });
  } catch (e) {
    console.warn(`[onboarding] seedCheckinCadence failed for ${workspaceId}:`, e);
  }
}
