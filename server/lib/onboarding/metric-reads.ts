// server/lib/onboarding/metric-reads.ts
//
// Cold-start metric reads for the goalPace detector. PURE extractors (THROW on a
// malformed payload — fail-closed, never fabricate a 0; same discipline as
// server/lib/signals/tracked-metrics.ts) + an engine-owned recipe map giving the
// Composio action + args for each metric. The engine's read layer (B3) invokes a
// recipe, runs the Composio action, and passes the result `data` to `extract`.
import type { ScalarMetric } from "./signal-reads";

/** PostHog WAU. VERIFIED envelope: { results: [[<value>]] } (tracked-metrics.ts). */
export function extractWau(payload: unknown): ScalarMetric {
  const rows = (payload as { results?: unknown })?.results;
  if (!Array.isArray(rows) || rows.length !== 1)
    throw new Error("extractWau: expected exactly 1 result row");
  const row = rows[0];
  if (!Array.isArray(row) || row.length !== 1)
    throw new Error("extractWau: expected exactly 1 column");
  const cell = row[0];
  if (typeof cell !== "number" || !Number.isFinite(cell))
    throw new Error("extractWau: cell is not a finite number");
  return { key: "wau", value: cell, unit: "count" };
}

/** Stripe MRR. PROVISIONAL — validate against the live Composio Stripe action on first connect (D13).
 *  Assumed payload shape: { data: [{ mrr: <n> }] }. */
export function extractMrr(payload: unknown): ScalarMetric {
  const first = (payload as { data?: Array<{ mrr?: unknown }> })?.data?.[0];
  const v = first?.mrr;
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new Error("extractMrr: missing/invalid mrr field");
  return { key: "mrr", value: v, unit: "usd" };
}

/** Engine-owned metric recipe: which Composio action + args produce a metric payload,
 *  and how to extract the ScalarMetric. `buildArguments` threads the per-workspace
 *  posthog project_id (from integrations.configuration.posthogProjectId). */
export interface MetricRecipe {
  source: string;                  // catalogKey: "posthog" | "stripe"
  metricKey: string;               // "wau" | "mrr"
  composioActionName: string;
  buildArguments(ctx: { projectId?: string }): Record<string, unknown>;
  extract(payload: unknown): ScalarMetric;
  provisional?: boolean;
}

// WAU HogQL: a single-value weekly-active-users aggregate (system-prompt.ts rule:
// PostHog reads must be single-value HogQL aggregates).
const WAU_HOGQL =
  "SELECT count(DISTINCT person_id) FROM events WHERE timestamp >= now() - INTERVAL 7 DAY";

export const METRIC_RECIPES: Record<string, MetricRecipe> = {
  wau: {
    source: "posthog",
    metricKey: "wau",
    composioActionName: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID", // existing curated read (posthog.ts)
    buildArguments: ({ projectId }) => {
      if (!projectId) throw new Error("WAU recipe requires a posthog project_id");
      return { project_id: String(projectId), query: { kind: "HogQLQuery", query: WAU_HOGQL } };
    },
    extract: extractWau,
  },
  mrr: {
    source: "stripe",
    metricKey: "mrr",
    // PROVISIONAL — confirm actual Stripe action slug on first connect (D13).
    composioActionName: "STRIPE_RETRIEVE_REPORTING_REPORT_RUN",
    // PROVISIONAL — real args TBD on live validation (D13).
    buildArguments: () => ({}),
    extract: extractMrr,
    provisional: true,
  },
};
