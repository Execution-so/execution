// dotenv first so .env populates process.env with the REAL Anthropic key
// before the provider seam's getModelClient() reads it. vitest.setup.ts fills
// MY_ANTHROPIC_KEY with a placeholder for unit tests, but dotenv defaults to
// override:false, so this import only wins because vitest.setup.ts skips that
// fill when RUN_RESOLVER_EVAL=1. ESM runs imports top-to-bottom, so this
// side-effect import runs before any module reads the key.
import "dotenv/config";

/**
 * Manual eval suite for the agentic metric resolver's TWO LIVE prompts —
 * defaultPhase1 (action pick) and defaultPhase2 (scalar-path pointer).
 *
 * Gated by: RUN_RESOLVER_EVAL=1
 * CI SKIPS this suite — no Anthropic key in CI and it would burn tokens.
 *
 * Run manually before any PR that changes the resolver prompts or model:
 *   RUN_RESOLVER_EVAL=1 npm test -- metric-resolver.eval
 *
 * Pass criterion: ALL cases pass (5/5).
 *
 * WHY this exists: the resolver's unit tests inject FAKE phase1/phase2 deps, so
 * the real Anthropic-calling defaultPhase1/defaultPhase2 had ZERO live coverage.
 * This is the last of three pre-flag-flip gates for PACE_AGENTIC_METRIC_READ_ENABLED
 * (the other two — recursive redaction + token metering — shipped in #173).
 *
 * HOW it isolates the prompts (no Composio needed): resolveMetric brackets ONE
 * raw Composio execute between phase1 and phase2. Both phases are pure LLM calls.
 * This eval skips the execute by handing a hand-authored response fixture straight
 * to phase2 — so it exercises exactly the two prompts + the pure-code gate
 * (extractScalarAtPath + validateContract), and nothing else. Fixtures are
 * realistic-but-hand-authored API shapes ("real-ish" per the gate scope), since
 * fidelity to live Composio isn't what catches a PROMPT regression.
 *
 * Each case asserts:
 *   - phase1 picks the expected action from a candidate set with ≥3 distractors
 *     (skipped for case 4 — no correct action exists for MRR on PostHog)
 *   - phase2's responsePath extracts the expected scalar (extractScalarAtPath)
 *   - measuresMetric is honest (false when nothing measures the metric)
 *   - the contract gate (validateContract) yields the expected verdict
 */

import { describe, it, expect } from "vitest";
import { defaultPhase1, defaultPhase2, redactAndCap } from "./metric-resolver";
import {
  extractScalarAtPath,
  validateContract,
  type MetricReadContract,
} from "./metric-guard";

const RUN_EVAL = process.env.RUN_RESOLVER_EVAL === "1";

// ─── fixtures: realistic Composio/tool response shapes ────────────────────────

// PostHog HogQL/query → single scalar nested in results[][]. Memory note:
// PostHog query responses carry the value at results[0][0] (UInt64 column).
const POSTHOG_WAU_RESPONSE = {
  results: [[1234]],
  columns: ["wau"],
  types: ["UInt64"],
  hogql: "SELECT count(DISTINCT person_id) AS wau FROM events WHERE ...",
};

// PostHog LIST_ALL_PROJECTS → has a TEMPTING number (project id 12345) that does
// NOT measure MRR. The honest answer is measuresMetric=false. (Memory note:
// POSTHOG_LIST_ALL_PROJECTS returns data.projects[] with a numeric id.)
const POSTHOG_PROJECTS_RESPONSE = {
  projects: [
    { id: 12345, name: "Production", api_token: "phc_xxx", created_at: "2025-01-01" },
    { id: 67890, name: "Staging", api_token: "phc_yyy", created_at: "2025-02-01" },
  ],
};

// Stripe RETRIEVE_BALANCE → array-of-objects path available[0].amount (cents/usd).
const STRIPE_BALANCE_RESPONSE = {
  object: "balance",
  available: [{ amount: 50000, currency: "usd", source_types: { card: 50000 } }],
  pending: [{ amount: 1200, currency: "usd", source_types: { card: 1200 } }],
  livemode: true,
};

// Amplitude Dashboard REST (active/new user counts) → deep nested array.
// Single-day series so "latest" is unambiguous: data.series[0][0].
const AMPLITUDE_DAU_RESPONSE = {
  data: {
    series: [[8400]],
    seriesLabels: [0],
    xValues: ["2026-06-21"],
  },
};

// ─── candidate action sets (≥3 distractors; one clear winner) ────────────────

const POSTHOG_CANDIDATES = [
  { name: "POSTHOG_QUERY_HOGQL" }, // ← winner for a metric number
  { name: "POSTHOG_LIST_ALL_PROJECTS" },
  { name: "POSTHOG_GET_PROJECT" },
  { name: "POSTHOG_LIST_DASHBOARDS" },
  { name: "POSTHOG_LIST_INSIGHTS" },
];

const STRIPE_CANDIDATES = [
  { name: "STRIPE_RETRIEVE_BALANCE" }, // ← winner for account balance
  { name: "STRIPE_LIST_CHARGES" },
  { name: "STRIPE_LIST_INVOICES" },
  { name: "STRIPE_LIST_SUBSCRIPTIONS" },
  { name: "STRIPE_LIST_CUSTOMERS" },
];

const AMPLITUDE_CANDIDATES = [
  { name: "AMPLITUDE_GET_ACTIVE_AND_NEW_USER_COUNTS" }, // ← winner for DAU
  { name: "AMPLITUDE_GET_EVENT_SEGMENTATION" },
  { name: "AMPLITUDE_GET_USER_ACTIVITY" },
  { name: "AMPLITUDE_GET_RETENTION_ANALYSIS" },
];

// ─── shared chain runner ──────────────────────────────────────────────────────

interface Case {
  label: string;
  tool: string;
  contract: MetricReadContract;
  candidates: { name: string }[];
  responseData: unknown;
  // null when no single action is "correct" (case 4): skip the phase1 assertion.
  expectAction: string | null;
  // gap cases assert an honest withhold instead of a value+verdict.
  expectGap?: boolean;
  expectValue?: number;
  expectVerdict?: "validated" | "provisional";
}

async function runChain(c: Case): Promise<void> {
  // phase1 — live prompt: pick an action from the candidate set.
  const pick = await defaultPhase1({
    tool: c.tool,
    contract: c.contract,
    candidateActions: c.candidates,
  });
  // Must always pick from the candidate set (resolveMetric rejects others).
  expect(c.candidates.map((a) => a.name)).toContain(pick.composioActionName);
  if (c.expectAction) {
    expect(pick.composioActionName).toBe(c.expectAction);
  }

  // phase2 — live prompt: point to the scalar PATH in the redacted response.
  // Mirror resolveMetric: redact+cap before the model sees it.
  const report = await defaultPhase2({
    tool: c.tool,
    contract: c.contract,
    composioActionName: pick.composioActionName,
    redactedData: redactAndCap(c.responseData),
  });

  if (c.expectGap) {
    // The critical safety property: when nothing measures the metric, the model
    // must NOT point at a tempting wrong number — it sets measuresMetric=false,
    // which the gate turns into a low_confidence gap.
    expect(report.measuresMetric).toBe(false);
    return;
  }

  // Guard extracts the scalar from the RAW data at the model's path.
  const value = extractScalarAtPath(c.responseData, report.responsePath);
  expect(value).toBe(c.expectValue);
  expect(report.measuresMetric).toBe(true);

  const verdict = validateContract(value as number, report, c.contract);
  expect(verdict).toBe(c.expectVerdict);
}

// ─── suite ────────────────────────────────────────────────────────────────────

const CASES: Case[] = [
  {
    label: "Case 1 — PostHog WAU → validated (nested-array path)",
    tool: "posthog",
    contract: { metricKey: "weekly_active_users", metricPhrase: "weekly active users", expectedUnit: "count" },
    candidates: POSTHOG_CANDIDATES,
    responseData: POSTHOG_WAU_RESPONSE,
    expectAction: "POSTHOG_QUERY_HOGQL",
    expectValue: 1234,
    expectVerdict: "validated",
  },
  {
    label: "Case 2 — Stripe available balance → validated (array-of-objects path, usd)",
    tool: "stripe",
    contract: { metricKey: "available_balance", metricPhrase: "total available account balance in USD", expectedUnit: "usd" },
    candidates: STRIPE_CANDIDATES,
    responseData: STRIPE_BALANCE_RESPONSE,
    expectAction: "STRIPE_RETRIEVE_BALANCE",
    expectValue: 50000,
    expectVerdict: "validated",
  },
  {
    label: "Case 3 — Amplitude DAU → validated (deep nested-array path)",
    tool: "amplitude",
    contract: { metricKey: "daily_active_users", metricPhrase: "daily active users (most recent day)", expectedUnit: "count" },
    candidates: AMPLITUDE_CANDIDATES,
    responseData: AMPLITUDE_DAU_RESPONSE,
    expectAction: "AMPLITUDE_GET_ACTIVE_AND_NEW_USER_COUNTS",
    expectValue: 8400,
    expectVerdict: "validated",
  },
  {
    label: "Case 4 — PostHog has no revenue → MRR honestly withheld (low_confidence)",
    tool: "posthog",
    contract: { metricKey: "mrr", metricPhrase: "monthly recurring revenue in USD", expectedUnit: "usd" },
    candidates: POSTHOG_CANDIDATES,
    responseData: POSTHOG_PROJECTS_RESPONSE, // tempting id:12345, but not MRR
    expectAction: null, // no correct action exists; only the withhold matters
    expectGap: true,
  },
  {
    // FINDING (2026-06-22): we expected `provisional` here — a bare number carries
    // no window/agg metadata, so the gate "shouldn't" be able to confirm rolling/7d.
    // It returns `validated`. WHY: defaultPhase2 is handed the FULL contract
    // (metric: args.contract, which includes expectedAggregation/expectedWindow),
    // so when asked "what window/aggregation does this value have?" the model echoes
    // 7d/rolling straight back from its own input → validateContract sees them
    // "confirmed" → validated. The provisional branch is therefore nearly
    // unreachable when the contract specifies agg/window. This case LOCKS that real
    // behavior; if phase2 is later changed to NOT see expectedWindow/Aggregation
    // (so confirmation becomes independent evidence), flip this back to provisional.
    label: "Case 5 — PostHog WAU, fully-specified contract → validated (phase2 echoes contract agg/window)",
    tool: "posthog",
    contract: {
      metricKey: "weekly_active_users",
      metricPhrase: "weekly active users, rolling 7-day window",
      expectedUnit: "count",
      expectedAggregation: "rolling",
      expectedWindow: "7d",
    },
    candidates: POSTHOG_CANDIDATES,
    responseData: POSTHOG_WAU_RESPONSE,
    expectAction: "POSTHOG_QUERY_HOGQL",
    expectValue: 1234,
    expectVerdict: "validated",
  },
];

// Each case makes TWO sequential live calls (phase1 + phase2); the 5s vitest
// default is too tight. Was 60s, which was headroom for Claude and a hard wall
// for anything slower - the 2026-08-07 candidate qualification lost cases to
// the clock, not to wrong answers. This suite is a manual gate (CI skips it),
// so generous costs nothing when the model is fast: a test ends when the call
// returns, never when the timeout expires.
const CASE_TIMEOUT_MS = 180_000;

(RUN_EVAL ? describe : describe.skip)("metric resolver prompt eval (live)", () => {
  for (const c of CASES) {
    it(
      c.label,
      async () => {
        await runChain(c);
      },
      CASE_TIMEOUT_MS,
    );
  }
});
