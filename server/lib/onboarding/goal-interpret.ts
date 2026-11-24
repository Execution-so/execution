/**
 * goal-interpret.ts
 *
 * Deterministic goal text → ParsedGoal conversion.
 * Pure: no Date, no I/O, no LLM. Fail-closed.
 */

export type GoalUnit = "usd" | "count" | "percent";

export interface ParsedGoal {
  raw: string;
  targetValue: number;
  unit: GoalUnit;
  direction: "increase" | "decrease";
  matchedMetric: string;
}

// SYNONYM_MAP removed — parseGoals now uses normalizeMetricKey (6-key space).
// Dead code: matchMetric was the only consumer; both removed in Task 9 key-space unification.

// ---------------------------------------------------------------------------
// Direction verbs
// ---------------------------------------------------------------------------
const DECREASE_VERBS = /\b(reduce|cut|lower|decrease|shrink|drop)\b/i;

// ---------------------------------------------------------------------------
// Target parsing
// ---------------------------------------------------------------------------

/**
 * Parsed raw token result. Returns null if the token is not an absolute target.
 */
interface TokenResult {
  value: number;
  unit: "usd" | "count" | "percent";
}

/**
 * Regex to detect a relative multiplier like "2x", "3X" — NOT an absolute target.
 * Must be checked BEFORE the general numeric parse.
 */
const RELATIVE_MULTIPLIER_RE = /\b\d+(\.\d+)?[xX]\b/;

/**
 * Token patterns (checked in order):
 * 1. $<number>[k|m|b]  — USD
 * 2. <number>[k|m|b]%  — Would be weird but let's handle percent first via %
 * 3. <number>%          — percent
 * 4. <number>[k|m|b]   — count
 * 5. bare integers / comma-formatted
 */
const USD_RE = /\$(\d[\d,]*(?:\.\d+)?)([kmb])?/i;
const PERCENT_RE = /\b(\d[\d,]*)%/i;
const COUNT_SUFFIX_RE = /\b(\d[\d,]*(?:\.\d+)?)([kmb])\b/i;
const BARE_INT_RE = /\b(\d[\d,]+)\b/; // 2+ digit groups (avoids single-digit noise)

function parseSuffix(suffix: string | undefined): number {
  if (!suffix) return 1;
  const s = suffix.toLowerCase();
  if (s === "k") return 1_000;
  if (s === "m") return 1_000_000;
  if (s === "b") return 1_000_000_000;
  return 1;
}

function stripCommas(s: string): number {
  return parseFloat(s.replace(/,/g, ""));
}

function extractTarget(text: string): TokenResult | null {
  // Guard: if the text contains a relative multiplier (e.g. "2x"), bail out.
  // "2x"/"3x" anywhere → drop the WHOLE goal, even if an absolute target also
  // appears ("grow 2x to $1M"). Conservative: a relative+absolute mix is ambiguous.
  if (RELATIVE_MULTIPLIER_RE.test(text)) {
    return null;
  }

  // 1. USD: $<digits>[k|m|b]
  const usdMatch = USD_RE.exec(text);
  if (usdMatch) {
    const raw = stripCommas(usdMatch[1]);
    const mult = parseSuffix(usdMatch[2]);
    return { value: raw * mult, unit: "usd" };
  }

  // 2. Percent: <digits>%
  const pctMatch = PERCENT_RE.exec(text);
  if (pctMatch) {
    return { value: stripCommas(pctMatch[1]), unit: "percent" };
  }

  // 3. Count with suffix: <digits>[k|m|b]
  const suffixMatch = COUNT_SUFFIX_RE.exec(text);
  if (suffixMatch) {
    const raw = stripCommas(suffixMatch[1]);
    const mult = parseSuffix(suffixMatch[2]);
    return { value: raw * mult, unit: "count" };
  }

  // 4. Bare integer (≥2 digits or comma-formatted)
  const bareMatch = BARE_INT_RE.exec(text);
  if (bareMatch) {
    const num = stripCommas(bareMatch[1]);
    if (num >= 10) {
      // ignore single or tiny digit matches that are likely ordinals/noise
      return { value: num, unit: "count" };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Unit reconciliation
// ---------------------------------------------------------------------------

/** Per-metric preferred unit when the token unit is ambiguous (count). */
const METRIC_UNIT: Record<string, "usd" | "count" | "percent"> = {
  mrr: "usd",
  wau: "count",
  mau: "count",
  dau: "count",
  churn: "percent",
  ltv: "usd",
};

function reconcileUnit(
  tokenUnit: GoalUnit,
  matchedMetric: string
): GoalUnit {
  // If the token already implies a clear non-count unit, trust it.
  if (tokenUnit === "usd" || tokenUnit === "percent") return tokenUnit;
  // For count tokens, prefer the metric's canonical unit if known.
  return METRIC_UNIT[matchedMetric] ?? tokenUnit;
}

// ---------------------------------------------------------------------------
// Direction
// ---------------------------------------------------------------------------

function detectDirection(text: string): "increase" | "decrease" {
  if (DECREASE_VERBS.test(text)) return "decrease";
  return "increase"; // default (covers increase verbs and no-verb goals)
}

// ---------------------------------------------------------------------------
// Public API — read-independent goal intents
// ---------------------------------------------------------------------------

/**
 * Canonical synonym table for metric key normalization.
 * Ordered so more-specific patterns (dau, mau) come before broader ones (wau);
 * wau's own "users" catch-all (needed for bare phrasing like "hit 10k users",
 * Task 9) also matches "daily/monthly active users", so dau/mau MUST stay ahead
 * of wau in this list or those phrases would resolve to the wrong key.
 * parseGoals and parseGoalIntents both use this table (6-key space).
 * The wau entry previously also carried a bare "active users" alternative; it
 * was dead weight (already subsumed by the "users" alternative right next to
 * it) and, read on its own, looked like it required no time-window qualifier
 * at all; removed rather than left as a second broad, unqualified term.
 */
const KEY_SYNONYMS: Array<[RegExp, string]> = [
  [/\b(mrr|arr|revenue|recurring)\b/i, "mrr"],
  [/\bchurn\b/i, "churn"],
  [/\b(ltv|lifetime value)\b/i, "ltv"],
  [/\b(dau|daily active)\b/i, "dau"],
  [/\b(mau|monthly active)\b/i, "mau"],
  [/\b(wau|weekly active|users|signups|sign-ups|retention)\b/i, "wau"],
];

export interface ParsedGoalIntent {
  phrase: string;
  metricKey: string;
  target?: { value: number; unit: "count" | "usd" | "percent" };
  direction: "increase" | "decrease";
}

/**
 * Normalize a goal phrase to a stable metric key.
 * Checks KEY_SYNONYMS first; falls back to a slugified head noun.
 */
export function normalizeMetricKey(phrase: string): string {
  for (const [re, key] of KEY_SYNONYMS) {
    if (re.test(phrase)) return key;
  }
  return (
    phrase
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 60) || "unknown"
  );
}

/**
 * Parse a list of raw annual goal strings into read-independent intent records.
 * Pure: no connected-metrics dependency, no I/O.
 */
export function parseGoalIntents(annualGoals: string[]): ParsedGoalIntent[] {
  return (annualGoals ?? []).map((g) => {
    const tokenResult = extractTarget(g);
    return {
      phrase: g,
      metricKey: normalizeMetricKey(g),
      target:
        tokenResult !== null
          ? { value: tokenResult.value, unit: tokenResult.unit }
          : undefined,
      direction: detectDirection(g),
    };
  });
}

// ---------------------------------------------------------------------------
// Public API — metric-matched (requires connectedMetrics)
// ---------------------------------------------------------------------------

/**
 * Parse a list of raw goal strings into metric-matched ParsedGoal records.
 *
 * Refactored (Task 9 key-space unification): now internally builds on
 * parseGoalIntents so both paths use the same 6-key normalizer (KEY_SYNONYMS).
 * The connectedMetrics presence filter is preserved — a goal is only emitted
 * when its normalised key exists in connectedMetrics (fail-closed).
 */
export function parseGoals(
  goals: string[],
  connectedMetrics: string[]
): ParsedGoal[] {
  const intents = parseGoalIntents(goals);
  const results: ParsedGoal[] = [];

  for (const intent of intents) {
    // Fail closed: no absolute target
    if (!intent.target) continue;

    // Fail closed: metric key not in connected metrics (no validated read exists)
    if (!connectedMetrics.includes(intent.metricKey)) continue;

    const unit = reconcileUnit(intent.target.unit, intent.metricKey);

    results.push({
      raw: intent.phrase,
      targetValue: intent.target.value,
      unit,
      direction: intent.direction,
      matchedMetric: intent.metricKey,
    });
  }

  return results;
}
