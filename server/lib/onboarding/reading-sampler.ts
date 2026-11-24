// server/lib/onboarding/reading-sampler.ts
//
// Bounded, no-LLM, no-transaction onboarding "reading" sampling run.
// Owns an in-process Map<workspaceId, RunState> (precedent: signalIngestionRunning
// process-local guard, server/index.ts), idempotent startReadingRun, polling
// getReadingStatus (memory only), the per-source PURE samplers, and discrete-pool-op
// persistence to workspace_signals (NEVER db.transaction — mirrors ingest.ts).
//
// Invariants (spec §3, all binding):
//   - Hard bounds: ≤2 external calls/source; per-source 20s race; whole-run 60s wall
//     clock (unreached sources → "connected"); single page per read; zero LLM calls;
//     all reads workspace-scoped via existing credentials.
//   - Purity: per-source samplers are pure (return counts, no side effects). Only
//     startReadingRun's loop calls upsertWorkspaceSignal / mutates RunState, and only
//     from a race result that resolved BEFORE timeout.
//   - Failure isolation: per-source try/catch → status "connected", counts empty.
import {
  getWorkspaceIntegrations,
  getGithubInstallationByWorkspace,
  getIntegrationCatalogRow,
  upsertWorkspaceSignal,
  getRecentWorkspaceSignals,
} from "../../storage";
import { countLinearIssues } from "../integrations/linear-sync";
import { countJiraIssues } from "../integrations/jira-sync";
import { countWorkspacePrs } from "../integrations/github-app/client";
import { sampleComposioApp } from "../../edition-apps";
import { dimensionsHash } from "../signals/dimensions-hash";
import type { ReadingStatusWire, ReadingSourceWire } from "@shared/onboarding-reading";

const NATIVE_KINDS = new Set(["jira", "linear", "slack", "github"]); // clickup has no sampler → generic
const PER_SOURCE_TIMEOUT_MS = 20_000;
const WHOLE_RUN_MS = 60_000;
const RUN_TTL_MS = 10 * 60 * 1000;

interface SourceCount {
  label: string;
  value: number;
  metric: string;
  capped?: boolean;
}
interface SourceProgress {
  source: string;
  displayName: string;
  status: "reading" | "done" | "connected";
  counts: SourceCount[];
}
interface RunState {
  startedAt: number;
  state: "running" | "done";
  sources: SourceProgress[];
}

const runs = new Map<string, RunState>();
// Tracks the detached runSamplers promise per workspace SO TESTS can await completion
// (the request path never awaits it — H4). Cleared alongside `runs`.
const inFlight = new Map<string, Promise<void>>();

function startOfUtcDay(d = new Date()): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

/**
 * Human display name for a source. Resolves from the catalog row's displayName
 * (getIntegrationCatalogRow(key)?.displayName — storage returns IntegrationCatalogEntry
 * with a `displayName: string` field) with a Title-Case fallback. ASYNC — a DB read,
 * within bounds (one cheap row read per enumerated source, done once at enumeration
 * time, not per count).
 */
async function displayNameFor(catalogKey: string): Promise<string> {
  if (catalogKey === "github") return "GitHub";
  const row = await getIntegrationCatalogRow(catalogKey);
  return row?.displayName ?? catalogKey.charAt(0).toUpperCase() + catalogKey.slice(1);
}

/**
 * Compose the user-facing count line from a source's counts. Empty → "Connected".
 * A count flagged `capped` already carries the "250+" in its `label` and renders the
 * label ALONE (no value prefix) so we get "250+ issues", NOT "250 250+ issues".
 */
function composeCountLine(counts: SourceCount[]): string {
  if (counts.length === 0) return "Connected";
  return counts.map((c) => (c.capped ? c.label : `${c.value.toLocaleString()} ${c.label}`)).join(" · ");
}

// ── PURE per-source samplers — return counts, NO side effects ──
async function sampleLinear(workspaceId: string): Promise<SourceCount[]> {
  const { issues, projects, issuesCapped } = await countLinearIssues(workspaceId);
  // When capped, label carries the full "250+ issues" text and `capped` tells composeCountLine
  // to render it WITHOUT the value prefix (→ "250+ issues", not "250 250+ issues"). `value`
  // is still the numeric 250 so totalDataPoints stays a number.
  const issuesCount: SourceCount = issuesCapped
    ? { label: `${issues}+ issues`, value: issues, metric: "issues", capped: true }
    : { label: "issues", value: issues, metric: "issues" };
  return [issuesCount, { label: "projects", value: projects, metric: "projects" }];
}

async function sampleJira(workspaceId: string): Promise<SourceCount[]> {
  const { issues, projects } = await countJiraIssues(workspaceId);
  // Jira's search/approximate-count is an estimate, so a count above zero says "about".
  // Same mechanism as the Linear cap: the label carries the number and `capped` renders it alone.
  const issuesCount: SourceCount =
    issues > 0
      ? { label: `about ${issues.toLocaleString()} issues`, value: issues, metric: "issues", capped: true }
      : { label: "issues", value: issues, metric: "issues" };
  return [issuesCount, { label: "projects", value: projects, metric: "projects" }];
}

async function sampleGithub(installation: {
  installationId: string;
  accountLogin: string;
  accountType: string;
}): Promise<SourceCount[]> {
  // countWorkspacePrs THROWS on error (H6) — do NOT swallow to 0 here. The per-source
  // try/catch in runSamplers maps a throw → status "connected" (neutral), so a transient
  // GitHub error degrades to "Connected" instead of a dishonest "0 PRs". A genuine 0 PRs
  // returns 0 → "0 PRs (last 6 months)" (honest).
  const prs = await countWorkspacePrs(installation.installationId, {
    accountLogin: installation.accountLogin,
    accountType: installation.accountType,
  });
  return [{ label: "PRs (last 6 months)", value: prs, metric: "prs" }];
}

function sampleSlack(configuration: unknown): SourceCount[] {
  const channels = (configuration as { channels?: unknown[] } | null)?.channels;
  const n = Array.isArray(channels) ? channels.length : 0;
  return [{ label: "channels", value: n, metric: "channels" }];
}

/** 20s race wrapper: bounds the orchestrator wait only. Resolving AFTER timeout is discarded. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false }> {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => {
      if (!done) {
        done = true;
        resolve({ ok: false });
      }
    }, ms);
    p.then((value) => {
      if (!done) {
        done = true;
        clearTimeout(t);
        resolve({ ok: true, value });
      }
    }).catch(() => {
      if (!done) {
        done = true;
        clearTimeout(t);
        resolve({ ok: false });
      }
    });
  });
}

async function persistCounts(workspaceId: string, source: string, counts: SourceCount[]): Promise<void> {
  const observedAt = startOfUtcDay();
  for (const c of counts) {
    // Persist `capped` in dimensions so DB-reconstruction (reconstructStatusFromSignals)
    // renders the cap cleanly too — "250+ issues", not "250 250+ issues" (M12 + H8).
    const dims = c.capped ? { label: c.label, capped: true } : { label: c.label };
    await upsertWorkspaceSignal({
      workspaceId,
      source,
      signalKey: `onboarding_${source}_${c.metric}`.slice(0, 64),
      value: c.value,
      unit: "count",
      dimensions: dims,
      dimensionsHash: dimensionsHash(dims),
      observedAt,
      rawRef: null,
    }); // discrete pool op — NEVER in db.transaction (IRON RULE)
  }
}

/**
 * Idempotent kick. Seeds RunState with ALL enumerated sources at status "reading",
 * returns the initial status SYNCHRONOUSLY (after the idempotency check + enumeration),
 * and fires the sampling loop NON-AWAITED (`void runSamplers(...)`). So POST /reading/start
 * returns immediately with `state: "running"` + all-sources-reading, and a later GET /status
 * poll shows progress as runSamplers mutates RunState per source. The enumeration itself
 * (two cheap storage reads) IS awaited — those settle in ms and seed the sources list.
 */
export async function startReadingRun(workspaceId: string): Promise<ReadingStatusWire> {
  const existing = runs.get(workspaceId);
  if (existing && Date.now() - existing.startedAt < RUN_TTL_MS) return toWire(existing);

  // Seed a synchronous placeholder BEFORE any awaits so a concurrent call
  // that passes the TTL guard above hits this entry on its own TTL check and
  // returns the already-running state (closes the await-gap idempotency race).
  const placeholder: RunState = { startedAt: Date.now(), state: "running", sources: [] };
  runs.set(workspaceId, placeholder);

  const integrations = (await getWorkspaceIntegrations(workspaceId)).filter((i: any) => i.status === "active");
  const github = await getGithubInstallationByWorkspace(workspaceId);

  const sources: SourceProgress[] = [];
  for (const i of integrations) {
    sources.push({
      source: i.integrationType,
      displayName: await displayNameFor(i.integrationType),
      status: "reading",
      counts: [],
    });
  }
  if (github) sources.push({ source: "github", displayName: "GitHub", status: "reading", counts: [] });

  // Populate the placeholder with the enumerated sources (mutate in place so
  // the inFlight promise and runSamplers share the same object reference).
  placeholder.sources = sources;
  const state = placeholder;

  // Fire-and-forget — do NOT await. The run mutates `state` in place; GET /status reads it.
  // A non-awaited rejection here would be an unhandled rejection, so catch + warn.
  const p = runSamplers(workspaceId, state, integrations, github).catch((err) =>
    console.warn(`[reading-sampler] run failed for ${workspaceId}:`, err),
  );
  inFlight.set(workspaceId, p);
  void p;

  return toWire(state); // state: "running", every source "reading"
}

/**
 * The actual bounded sampling loop. Runs detached from the request. Mutates `state` per source.
 * Bounds: per-source 20s race (caps each), AND a 60s whole-run wall clock — before each source
 * we check Date.now() < runDeadline; sources past the deadline are marked "connected" and skipped
 * (no NEW source starts past 60s). A result that resolves AFTER its source's deadline is discarded
 * (purity invariant — no persist). The one in-flight source can push slightly past 60s (its own 20s
 * race caps it); that is accepted.
 */
async function runSamplers(
  workspaceId: string,
  state: RunState,
  integrations: any[],
  github: { installationId: string; accountLogin: string; accountType: string } | null | undefined,
): Promise<void> {
  const runDeadline = state.startedAt + WHOLE_RUN_MS;
  // Sequential — <=12 sources, 1-2 calls each.
  for (const sp of state.sources) {
    if (Date.now() >= runDeadline) {
      sp.status = "connected";
      continue;
    } // past 60s → no new source starts
    let sampler: Promise<SourceCount[]>;
    if (sp.source === "github" && github) sampler = sampleGithub(github);
    else if (sp.source === "linear") sampler = sampleLinear(workspaceId);
    else if (sp.source === "jira") sampler = sampleJira(workspaceId);
    else if (sp.source === "slack")
      sampler = Promise.resolve(sampleSlack(integrations.find((i: any) => i.integrationType === "slack")?.configuration));
    else if (NATIVE_KINDS.has(sp.source)) sampler = Promise.resolve([]); // clickup etc. → generic no-read
    else sampler = sampleComposioApp(workspaceId, sp.source);

    try {
      const raced = await withTimeout(sampler, PER_SOURCE_TIMEOUT_MS);
      // Discard a result that came back after the whole-run deadline (purity — no persist past 60s).
      if (raced.ok && raced.value.length > 0 && Date.now() <= runDeadline + PER_SOURCE_TIMEOUT_MS) {
        sp.counts = raced.value;
        sp.status = "done";
        await persistCounts(workspaceId, sp.source, raced.value); // ONLY pre-timeout results persist
      } else {
        sp.status = "connected"; // timed out, failed, no counts, or resolved past the run deadline
      }
    } catch {
      sp.status = "connected"; // a sampler throw (e.g. countWorkspacePrs error) → neutral "Connected"
    }
  }
  state.state = "done";
}

export function getReadingStatus(workspaceId: string): ReadingStatusWire | null {
  const state = runs.get(workspaceId);
  return state ? toWire(state) : null;
}

/** Test-only: clear the module-level run maps so each test starts with a clean idempotency state. */
export function __resetReadingRuns(): void {
  runs.clear();
  inFlight.clear();
}

/** Test-only: await the detached sampling loop (the request path never awaits it — H4). */
export function __awaitReadingRun(workspaceId: string): Promise<void> {
  return inFlight.get(workspaceId) ?? Promise.resolve();
}

function toWire(state: RunState): ReadingStatusWire {
  const sources: ReadingSourceWire[] = state.sources.map((s) => ({
    source: s.source,
    displayName: s.displayName,
    status: s.status,
    countLine: composeCountLine(s.counts),
  }));
  const totalDataPoints = state.sources.reduce((sum, s) => sum + s.counts.reduce((a, c) => a + c.value, 0), 0);
  return { state: state.state, sources, totalDataPoints, sourceCount: sources.length };
}

/**
 * Rebuild a `done` status view when the polling instance has no in-memory RunState
 * (process restart / different instance). H8 — reconstruct by enumerating the
 * CURRENTLY-ACTIVE integrations + GitHub installation (NOT by scanning every recent
 * onboarding_ row): for each active source, attach today's freshest onboarding_<source>_*
 * row(s) → counts/done; absent → "connected". This (a) NEVER includes a source that was
 * disconnected since its rows were written, and (b) INCLUDES a connected-but-unsampled
 * source (e.g. its sampler failed) as "connected" rather than dropping it.
 */
export async function reconstructStatusFromSignals(workspaceId: string): Promise<ReadingStatusWire> {
  const integrations = (await getWorkspaceIntegrations(workspaceId)).filter((i: any) => i.status === "active");
  const github = await getGithubInstallationByWorkspace(workspaceId);
  const activeSources: string[] = [...integrations.map((i: any) => i.integrationType as string), ...(github ? ["github"] : [])];

  const sources: ReadingSourceWire[] = [];
  let totalDataPoints = 0;
  for (const source of activeSources) {
    // Freshest onboarding_ rows for THIS active source from today (observedAt-desc, dedup by metric).
    const recent = await getRecentWorkspaceSignals(workspaceId, { source, sinceDays: 1, limit: 50 });
    const onboardingRows = recent.filter((r) => r.signalKey.startsWith("onboarding_"));
    const counts: SourceCount[] = [];
    const seenMetrics = new Set<string>();
    for (const r of onboardingRows) { // observedAt-desc → first per metric is freshest
      const metric = r.signalKey.replace(`onboarding_${source}_`, "");
      if (seenMetrics.has(metric)) continue;
      seenMetrics.add(metric);
      const dims = r.dimensions as { label?: string; capped?: boolean } | null;
      counts.push({ label: dims?.label ?? "items", value: r.value ?? 0, metric, capped: dims?.capped === true });
    }
    totalDataPoints += counts.reduce((a, c) => a + c.value, 0);
    sources.push({
      source,
      displayName: await displayNameFor(source),
      status: counts.length > 0 ? "done" : "connected", // present → done; absent → connected (never dropped)
      countLine: composeCountLine(counts),
    });
  }
  return { state: "done", sources, totalDataPoints, sourceCount: sources.length };
}

/** Pure: compose the generation grounding block from onboarding_ signal rows. Empty → "". */
export function buildConnectedToolsBlock(
  rows: { source: string; value: number | null; dimensions: unknown }[],
  displayNames: Map<string, string>,
): string {
  if (rows.length === 0) return "";
  const bySource = new Map<string, string[]>();
  for (const r of rows) {
    const dims = r.dimensions as { label?: string; capped?: boolean } | null;
    const label = dims?.label ?? "items";
    const list = bySource.get(r.source) ?? [];
    // A capped label already carries its number ("250+ issues", "about 873 issues").
    list.push(dims?.capped ? label : `${(r.value ?? 0).toLocaleString()} ${label}`);
    bySource.set(r.source, list);
  }
  const lines: string[] = [];
  for (const [source, parts] of Array.from(bySource)) {
    lines.push(`- ${displayNames.get(source) ?? source}: ${parts.join(", ")}`);
  }
  return [
    "## Connected tool data (read-only sample)",
    ...lines,
    "Ground key results in this real data where relevant. Do not invent metrics beyond what is listed here.",
  ].join("\n");
}
