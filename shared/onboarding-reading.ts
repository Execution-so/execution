// shared/onboarding-reading.ts
// Onboarding Connect + Reading bundle (Part 3) — shared roster + wire contract.
// Roster cards resolve LIVE state (connected/status/logo) against the catalog API;
// this const only carries the curation (group + key + punchy blurb).

export type RosterGroup = "EXECUTION & DELIVERY" | "REVENUE & GROWTH" | "COMMS & DOCS";

export interface RosterEntry {
  group: RosterGroup;
  catalogKey: string;
  blurb: string;
}

/**
 * Curated Step-2 roster (spec §Curated roster). ONLY verified-connectable
 * catalogKeys (Task 2 Step 0 prod check) — no dead tiles. ClickUp is
 * intentionally excluded (low ICP overlap; reachable via search). Drop any
 * surface key that didn't resolve in the catalog at implementation time.
 *
 * Resolved + connectable (Task 2 Step 0):
 *   supported_now:    linear, jira, github, slack, notion, posthog
 *   surface_integration: hubspot, salesforce, asana, amplitude, stripe, googledrive
 *   absent/dropped:   confluence (not in catalog), clickup (search-only)
 */
export const ONBOARDING_ROSTER: RosterEntry[] = [
  // EXECUTION & DELIVERY
  { group: "EXECUTION & DELIVERY", catalogKey: "linear", blurb: "Issues, cycles & projects" },
  { group: "EXECUTION & DELIVERY", catalogKey: "jira", blurb: "Epics, sprints & status" },
  { group: "EXECUTION & DELIVERY", catalogKey: "github", blurb: "PRs, releases & velocity" },
  { group: "EXECUTION & DELIVERY", catalogKey: "asana", blurb: "Tasks & milestones" },
  // REVENUE & GROWTH
  { group: "REVENUE & GROWTH", catalogKey: "stripe", blurb: "MRR, churn & expansion" },
  { group: "REVENUE & GROWTH", catalogKey: "hubspot", blurb: "Pipeline & deals" },
  { group: "REVENUE & GROWTH", catalogKey: "salesforce", blurb: "Accounts & forecast" },
  { group: "REVENUE & GROWTH", catalogKey: "amplitude", blurb: "Activation & retention" },
  { group: "REVENUE & GROWTH", catalogKey: "posthog", blurb: "Product analytics & funnels" },
  // COMMS & DOCS
  { group: "COMMS & DOCS", catalogKey: "slack", blurb: "Decisions & blockers" },
  { group: "COMMS & DOCS", catalogKey: "notion", blurb: "Strategy docs & specs" },
  { group: "COMMS & DOCS", catalogKey: "googledrive", blurb: "Sheets & memos" },
];

/** CSV of every roster catalogKey — for the catalog `keys=` query param (one-request resolve). */
export const ONBOARDING_ROSTER_KEYS = ONBOARDING_ROSTER.map((e) => e.catalogKey).join(",");

// ── Reading wire contract (server-composed; client hooks MUST NOT hand-mirror) ──

export type ReadingSourceStatus = "reading" | "done" | "connected";

export interface ReadingSourceWire {
  source: string;        // catalogKey
  displayName: string;
  /** Composed server-side from the source's counts (one formatting source of truth). */
  countLine: string;     // e.g. "1,204 issues · 28 projects", "318 PRs · 6 mo history", or "Connected"
  status: ReadingSourceStatus;
}

export interface ReadingStatusWire {
  state: "running" | "done";
  sources: ReadingSourceWire[];
  totalDataPoints: number;
  sourceCount: number;
}
