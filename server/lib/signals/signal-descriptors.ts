export type MetricKind = "count" | "currency" | "percent" | "duration" | "rate";
export type SignalSemantics = "snapshot" | "cumulative" | "delta" | "sampled";

export interface SignalDescriptor {
  /** Human label for UI attribution (DD3) — NEVER the raw signalKey. */
  label: string;
  /** What the number counts, read after it in a sentence ("12 pull requests merged in the
   * last 7 days"). Absent: the unit stands in ("12 pages"). */
  noun?: string;
  metricKind: MetricKind;
  unit: string;
  /** Exposed in the suggest menu (L2-4). */
  linkable: boolean;
  /** R11: only snapshot-semantic signals may feed a KR's current_value. */
  feedsValueEligible: boolean;
  semantics: SignalSemantics;
}

const DESCRIPTORS: Record<string, Record<string, SignalDescriptor>> = {
  notion: {
    notion_pages_sampled: {
      label: "Pages",
      metricKind: "count",
      unit: "pages",
      linkable: true,
      feedsValueEligible: false, // R11: first-page sample, capped ~25 — not a snapshot reading
      semantics: "sampled",
    },
  },
  linear: {
    linear_open_issue_count: {
      label: "Linear issues (not archived)", // R3: the recipe counts every non-archived issue, done ones included
      noun: "issues (not archived)",
      metricKind: "count",
      unit: "count",
      linkable: true,
      feedsValueEligible: true,
      semantics: "snapshot",
    },
  },
  github: {
    github_prs_merged_7d: {
      label: "PRs merged (last 7 days)",
      noun: "pull requests merged in the last 7 days",
      metricKind: "count",
      unit: "count",
      linkable: true,
      feedsValueEligible: true, // a rolling 7-day count read once a day is a snapshot of that window
      semantics: "snapshot",
    },
  },
  posthog: {
    posthog_wau: {
      label: "Weekly active users",
      noun: "weekly active users",
      metricKind: "count",
      unit: "count",
      linkable: true,
      feedsValueEligible: true, // a rolling 7-day count read once a day, like github_prs_merged_7d
      semantics: "snapshot",
    },
  },
};

export function signalDescriptor(source: string, signalKey: string): SignalDescriptor | null {
  return DESCRIPTORS[source]?.[signalKey] ?? null;
}

import { getTrackedMetricsForWorkspace } from "../../storage";

export type DescriptorResolver = (source: string, signalKey: string) => SignalDescriptor | null;

/**
 * Workspace-aware descriptor resolution (value-feed §6): static registry first,
 * then this workspace's tracked_metrics rows. ONE batched query — load once per
 * request/pass and reuse the returned sync lookup (avoids N+1 in suggest-links).
 */
export async function loadDescriptorResolver(workspaceId: string): Promise<DescriptorResolver> {
  const rows = await getTrackedMetricsForWorkspace(workspaceId);
  const byKey = new Map(rows.map((r) => [`${r.source}|${r.signalKey}`, r]));
  return (source, signalKey) => {
    const stat = signalDescriptor(source, signalKey);
    if (stat) return stat;
    const row = byKey.get(`${source}|${signalKey}`);
    if (!row) return null;
    return {
      label: row.label,
      metricKind: row.metricKind as MetricKind,
      unit: row.unit,
      linkable: true,
      feedsValueEligible: row.semantics === "snapshot",
      semantics: row.semantics as SignalSemantics,
    };
  };
}
