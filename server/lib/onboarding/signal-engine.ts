// server/lib/onboarding/signal-engine.ts
//
// Run-orchestration HUB for the cold-start signal engine. Assembles every
// Lane-A/B piece (reads → detectors → ranking → narration → persistence) into a
// single async, conversationId-keyed run. Mirrors reading-sampler.ts:
//   - in-process Map keyed by conversationId + inFlight Map for tests
//   - synchronous placeholder claim before any racing await (idempotency)
//   - detached `void p` run (request path never awaits the work)
//   - getXStatus that reconstructs from the durable persistence when the
//     in-memory state is absent (process restart / different instance)
//
// Idempotency + durability extend reading-sampler with a runKey + a durable
// lease (a wedged `running` older than RUN_LEASE_MS is reclaimed).
//
// IRON RULES (this is the careful-path task):
//   - NO db.transaction anywhere around the reads or the Sonnet/narrate call —
//     the engine holds NO pooled connection across the model call. Persistence
//     (save/get) are discrete pool ops.
//   - checkTokenBudget BEFORE narration (gate); consumeTokens AFTER (charge),
//     with userId. Budget-denied → deterministic computedClaim fallback (still
//     honest), NEVER a Sonnet call.
//   - Model ids only via narrate's getModelClient (provider seam) — the engine
//     never calls Anthropic directly.
//   - Array.from(new Set(...)) never spread-of-Set (tsconfig has no target).

import { createHash } from "node:crypto";
import {
  runSourceReads as realRunSourceReads,
  type SourceReader,
  type SourceRead,
} from "./signal-reads";
import { listWorkspaceClosedItems, listWorkspaceOpenIssues } from "../integrations/github-app/client";
import { listLinearIssues } from "../integrations/linear-sync";
import { listJiraIssues } from "../integrations/jira-sync";
import { METRIC_RECIPES } from "./metric-reads";
import { parseGoals, parseGoalIntents, type ParsedGoalIntent } from "./goal-interpret";
import {
  resolveMetric,
  RESOLVER_VERSION,
  defaultPhase1,
  defaultPhase2,
  type GapReason,
} from "./metric-resolver";
import type { MetricReadContract } from "./metric-guard";
import { routeMetric, candidateActionsFor } from "./metric-routing";
import { upsertReadGap, type ReadGapReason } from "./gap-store";
import { isAgenticMetricReadEnabled } from "./signal-engine-flag";
import {
  getConnectedReadContext,
  type ConnectedReadContext,
} from "../integrations/catalog/catalog-store";
import { detectUnownedWork } from "./detectors/unowned-work";
import { detectStaleHighActivity } from "./detectors/stale-high-activity";
import { detectGoalPace } from "./detectors/goal-pace";
import { rankCandidates } from "./detectors/registry";
import type { CandidateSignal } from "./detectors/types";
import { narrateCards as realNarrateCards } from "./narrate";
import {
  saveOnboardingSignalRun,
  getOnboardingSignalRun,
  getWorkspaceIntegrations,
  getGithubInstallationByWorkspace,
  getPulseMessages,
} from "../../storage";
import { getPriorOnboardingState } from "../pace/onboarding-state";
import {
  checkTokenBudget as realCheckTokenBudget,
  consumeTokens as realConsumeTokens,
} from "../billing/token-tracker";
import { runComposioRead } from "../../edition-apps";
import { workspaceHasFeature } from "../billing/tier-guard";
import type {
  SignalCardWire,
  SignalStatusWire,
  SignalRunStatus,
  AgenticRead,
  MetricRead,
} from "@shared/onboarding-signals";
import { agenticMetricLabel } from "./metric-labels";

// ── tuning constants ──────────────────────────────────────────────────────────
const ENGINE_VERSION = "v2";
const RUN_LEASE_MS = 10 * 60 * 1000; // a `running` run older than this is wedged → reclaim
export const DETECTOR_WINDOW_DAYS = 14;
export const DETECTOR_MIN_ACTIVITY = 5;
const CONFIDENCE_FLOOR = 0.5;
const CARD_CAP = 6;
// Per-RUN cap on agentic metric resolutions (each = up to 2 LLM calls + 1 execute).
// Bounds cost + latency on the long-tail read path. Total across the whole run.
export const MAX_AGENTIC_RESOLUTIONS = 3;
// Deadline for a single agentic resolution — must be < the per-source 20s cap in
// signal-reads.ts so resolveMetric's own timeout wins before runSourceReads' does.
const AGENTIC_RESOLVE_DEADLINE_MS = 15_000;
const DETERMINISTIC_PRIORITY = 100;
const AGENTIC_PRIORITY = 50;

// The resolver's GapReason has two values the DB read_gap_reason enum lacks
// (non_scalar, low_confidence). Map them to the nearest DB-valid reason; the
// rest pass through unchanged.
function mapGapReason(reason: GapReason): ReadGapReason {
  if (reason === "non_scalar" || reason === "low_confidence") return "ambiguous";
  return reason;
}

/** catalogKeys with a deterministic METRIC_RECIPE (so routeMetric treats them as covered). */
const RECIPE_SOURCES = new Set(Object.values(METRIC_RECIPES).map((r) => r.source));
/** metricKeys → the catalogKey that covers them deterministically. */
const RECIPE_METRIC_TO_SOURCE: Record<string, string> = Object.fromEntries(
  Object.values(METRIC_RECIPES).map((r) => [r.metricKey, r.source]),
);

// ── injectable deps (so tests never hit live APIs) ──────────────────────────────
export interface SignalEngineDeps {
  runSourceReads: typeof realRunSourceReads;
  narrateCards: typeof realNarrateCards;
  checkTokenBudget: typeof realCheckTokenBudget;
  consumeTokens: typeof realConsumeTokens;
  /** Default builds the real labeled readers; tests inject a fake returning canned reads. */
  buildReaders: (ctx: {
    workspaceId: string;
    integrations: any[];
    github: { installationId: string; accountLogin: string; accountType: string } | null;
    /** Read-independent goal intents (Task 6) — drives the agentic reader path. */
    goalIntents: ParsedGoalIntent[];
    /** Per-connected-tool read context (flag-gated; empty when the agentic flag is off). */
    connectedTools?: ConnectedReadContext[];
    /** Budget gate for the agentic readers (called BEFORE each model call). */
    checkTokenBudget?: typeof realCheckTokenBudget;
    /** User id for token metering (agentic readers charge consumeTokens after each resolution). */
    userId?: string;
    /** Token charge function threaded to agentic readers so they can meter usage. */
    consumeTokens?: typeof realConsumeTokens;
  }) => SourceReader[];
  now: () => Date;
}

const defaultDeps: SignalEngineDeps = {
  runSourceReads: realRunSourceReads,
  narrateCards: realNarrateCards,
  checkTokenBudget: realCheckTokenBudget,
  consumeTokens: realConsumeTokens,
  buildReaders: defaultBuildReaders,
  now: () => new Date(),
};

// ── in-process run registry (mirror reading-sampler; keyed by conversationId) ───
interface RunState {
  runKey: string;
  status: SignalRunStatus;
  cards: SignalCardWire[];
  agenticReads: AgenticRead[];
  startedAt: number; // ms epoch — lease anchor
}
const runs = new Map<string, RunState>();
// Tracks the detached runEngine promise per conversation SO TESTS can await it
// (the request path never awaits it). Cleared alongside `runs`.
const inFlight = new Map<string, Promise<void>>();

function warn(label: string) {
  return (err: unknown) => console.warn(`[signal-engine] ${label}:`, err);
}

function toWire(state: RunState): SignalStatusWire {
  return { status: state.status, cards: state.cards, agenticReads: state.agenticReads };
}

/** Collect agentic-resolved metrics from ok sources. Pure helper — no I/O.
 *  Skips deterministic metrics (origin !== "agentic"). */
export function collectAgenticReads(
  okSources: Array<{ source: string; metrics?: Array<{ key: string; value: number; unit: string; origin?: string }> }>,
): AgenticRead[] {
  return okSources.flatMap((s) =>
    (s.metrics ?? [])
      .filter((m) => m.origin === "agentic")
      .map((m) => ({
        tool: s.source,
        metricKey: m.key,
        label: agenticMetricLabel(m.key),
        value: m.value,
        unit: m.unit,
      })),
  );
}

// ── source label map ────────────────────────────────────────────────────────────
const SOURCE_LABELS: Record<string, string> = {
  linear: "Linear",
  jira: "Jira",
  github: "GitHub",
  posthog: "PostHog",
  stripe: "Stripe",
};
export function prettySourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source.charAt(0).toUpperCase() + source.slice(1);
}

// ── default reader construction ─────────────────────────────────────────────────
/**
 * Build the real, labeled per-source readers for a workspace. Each reader is a
 * `() => Promise<SourceRead>` carrying a `.sourceName` so runSourceReads can name
 * a failure/timeout (its fallback reads `(reader as any).sourceName`). Reader
 * bodies are tolerant — a thrown helper propagates into runSourceReads' per-source
 * try/timeout, which converts it to `read: "failed"`. We never crash the bundle.
 */
export function defaultBuildReaders(ctx: {
  workspaceId: string;
  integrations: any[];
  github: { installationId: string; accountLogin: string; accountType: string } | null;
  goalIntents: ParsedGoalIntent[];
  connectedTools?: ConnectedReadContext[];
  checkTokenBudget?: typeof realCheckTokenBudget;
  userId?: string;
  consumeTokens?: typeof realConsumeTokens;
}): SourceReader[] {
  const { workspaceId, integrations, github, goalIntents, connectedTools, checkTokenBudget, userId, consumeTokens } = ctx;
  const readers: SourceReader[] = [];
  const hasActive = (type: string) =>
    integrations.some((i) => i.integrationType === type);

  // GitHub — native installation (not in the integrations table).
  if (github) {
    const r: SourceReader = async () => {
      const account = { accountLogin: github.accountLogin, accountType: github.accountType };
      // Two reads side by side, inside the one per-source timeout. The closed
      // read fails on its own: the open issues still feed unownedWork, and
      // closedItemsRead:false keeps github out of staleHighActivity's "0 closed".
      const [open, closed] = await Promise.allSettled([
        listWorkspaceOpenIssues(github.installationId, account),
        listWorkspaceClosedItems(github.installationId, {
          ...account,
          since: new Date(Date.now() - DETECTOR_WINDOW_DAYS * 86_400_000),
        }),
      ]);
      if (open.status === "rejected") throw open.reason;
      return {
        source: "github",
        read: "ok",
        issues: [...open.value.items, ...(closed.status === "fulfilled" ? closed.value.items : [])],
        closedItemsRead: closed.status === "fulfilled" && closed.value.complete,
      };
    };
    (r as any).sourceName = "github";
    readers.push(r);
  }

  // Linear.
  if (hasActive("linear")) {
    const r: SourceReader = async () => {
      const { items } = await listLinearIssues(workspaceId);
      return { source: "linear", read: "ok", issues: items };
    };
    (r as any).sourceName = "linear";
    readers.push(r);
  }

  // Jira.
  if (hasActive("jira")) {
    const r: SourceReader = async () => {
      const { items } = await listJiraIssues(workspaceId);
      return { source: "jira", read: "ok", issues: items };
    };
    (r as any).sourceName = "jira";
    readers.push(r);
  }

  // PostHog — metric read (WAU). Needs a project id from configuration; OMIT the
  // reader when absent (no read rather than a guaranteed failure).
  if (hasActive("posthog")) {
    const posthog = integrations.find((i) => i.integrationType === "posthog");
    const projectId = (posthog?.configuration as { posthogProjectId?: string } | null)
      ?.posthogProjectId;
    if (projectId) {
      const recipe = METRIC_RECIPES.wau;
      const r: SourceReader = async () => {
        const result = await runComposioRead({
          workspaceId,
          catalogKey: "posthog",
          composioActionName: recipe.composioActionName,
          arguments: recipe.buildArguments({ projectId: String(projectId) }),
        });
        if (!result.success) return { source: "posthog", read: "failed" };
        const metric = recipe.extract(result.data ?? {}); // throws on malformed → caught below
        return {
          source: "posthog",
          read: "ok",
          metrics: [{ ...metric, origin: "deterministic", priority: DETERMINISTIC_PRIORITY }],
        };
      };
      (r as any).sourceName = "posthog";
      readers.push(r);
    }
  }

  // Stripe — PROVISIONAL (MRR). Stripe is not curated/allowlisted on the read path
  // yet, so this will almost certainly fail-isolate to read:"failed". Included as a
  // forward seam; do NOT special-case the expected failure.
  if (hasActive("stripe")) {
    const recipe = METRIC_RECIPES.mrr;
    const r: SourceReader = async () => {
      const result = await runComposioRead({
        workspaceId,
        catalogKey: "stripe",
        composioActionName: recipe.composioActionName,
        arguments: recipe.buildArguments({}),
      });
      if (!result.success) return { source: "stripe", read: "failed" };
      const metric = recipe.extract(result.data ?? {});
      return {
        source: "stripe",
        read: "ok",
        metrics: [{ ...metric, origin: "deterministic", priority: DETERMINISTIC_PRIORITY }],
      };
    };
    (r as any).sourceName = "stripe";
    readers.push(r);
  }

  // ── Agentic metric readers (long tail) — FLAG-GATED. ──────────────────────────
  // For each goal intent whose metric has no deterministic recipe covering a
  // connected tool, route the metric to candidate connected tools and push a
  // best-effort agentic reader (LLM picks action+path; a code guard reads the
  // scalar). Bounded by a per-RUN cap. Each reader is fail-isolated by
  // runSourceReads' per-source try/timeout — NO transaction around resolve+gap.
  if (isAgenticMetricReadEnabled()) {
    const tools = connectedTools ?? [];
    // routeMetric's shape: catalogKey + category + hasRecipe (recipe = covered).
    const routeTools = tools.map((t) => ({
      catalogKey: t.catalogKey,
      category: t.category,
      hasRecipe: RECIPE_SOURCES.has(t.catalogKey),
    }));
    const connectedKeys = new Set(tools.map((t) => t.catalogKey));
    // Metrics already covered by a CONNECTED deterministic recipe → never agentic.
    const coveredMetricKeys = new Set(
      Object.entries(RECIPE_METRIC_TO_SOURCE)
        .filter(([, source]) => connectedKeys.has(source))
        .map(([metricKey]) => metricKey),
    );

    const seenPairs = new Set<string>(); // dedupe (metricKey|tool) across intents
    let budget = MAX_AGENTIC_RESOLUTIONS;

    for (const intent of goalIntents) {
      if (budget <= 0) break;
      if (coveredMetricKeys.has(intent.metricKey)) continue;
      const routed = routeMetric(intent.metricKey, routeTools);
      for (const tool of routed) {
        if (budget <= 0) break;
        const pairKey = `${intent.metricKey}|${tool}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        budget -= 1;

        const toolCtx = tools.find((t) => t.catalogKey === tool);
        const supportedActions = toolCtx?.supportedActions ?? [];
        const contract: MetricReadContract = {
          metricKey: intent.metricKey,
          metricPhrase: intent.phrase,
          expectedUnit: intent.target?.unit ?? "count",
          // agg/window left undefined for v1 — the contract still validates the
          // unit; resolveMetric returns "provisional" when it can't confirm them.
        };

        const r: SourceReader = async () => {
          // Budget gate BEFORE the model call.
          if (checkTokenBudget) {
            const b = await checkTokenBudget(workspaceId);
            if (!b.allowed) return { source: tool, read: "ok", metrics: [] };
          }
          const res = await resolveMetric(workspaceId, tool, contract, {
            candidateActions: candidateActionsFor(
              tool,
              supportedActions.map((a) => ({
                name: a.composioActionName,
                requiresApproval: a.requiresApproval,
                paramsSchema: a.paramsSchema,
              })),
            ),
            phase1: defaultPhase1,
            phase2: defaultPhase2,
            deadlineMs: AGENTIC_RESOLVE_DEADLINE_MS,
          });

          // Meter agentic reads: charge consumeTokens after each resolution (best-effort,
          // discrete op — mirrors the narration charge pattern; never inside a transaction).
          if (
            consumeTokens &&
            userId &&
            res.usage.promptTokens + res.usage.completionTokens > 0
          ) {
            consumeTokens({
              workspaceId,
              userId,
              model: "engine",
              requestType: "onboarding_metric_resolution",
              promptTokens: res.usage.promptTokens,
              completionTokens: res.usage.completionTokens,
            }).catch(warn("agentic resolveMetric consumeTokens"));
          }

          if (res.ok && res.confidence === "validated") {
            return {
              source: tool,
              read: "ok",
              metrics: [
                {
                  key: intent.metricKey,
                  value: res.value,
                  unit: res.unit,
                  origin: "agentic",
                  priority: AGENTIC_PRIORITY,
                },
              ],
            };
          }

          if (res.ok && res.confidence === "provisional") {
            // Not anchored — a provisional read is unsafe as a baseline. Log a gap.
            await upsertReadGap({
              workspaceId,
              dataType: "metric",
              tool,
              targetKey: intent.metricKey,
              targetPhrase: intent.phrase,
              reason: "ambiguous",
              resolverVersion: RESOLVER_VERSION,
              contextJson: { resolverReason: "provisional", provisionalValue: res.value },
            });
            return { source: tool, read: "ok", metrics: [] };
          }

          // res.ok === false → gap. (The `!res.ok` guard narrows res to the gap
          // variant so `res.reason` is typed.)
          if (!res.ok) {
            await upsertReadGap({
              workspaceId,
              dataType: "metric",
              tool,
              targetKey: intent.metricKey,
              targetPhrase: intent.phrase,
              reason: mapGapReason(res.reason),
              resolverVersion: RESOLVER_VERSION,
              contextJson: { resolverReason: res.reason },
            });
          }
          return { source: tool, read: "ok", metrics: [] };
        };
        (r as any).sourceName = tool;
        (r as any).agentic = true;
        readers.push(r);
      }
    }
  }

  return readers;
}

// ── runKey computation ──────────────────────────────────────────────────────────
function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function computeRunKey(
  conversationId: string,
  profile: { annualGoals: string[] | null; challenges: string[] | null },
  integrations: any[],
  github: { installationId: string } | null,
  // Task 6 (flag-gated): per-connected-tool catalog fingerprint. When the agentic
  // flag is OFF this is ignored entirely so the key stays byte-identical to the
  // pre-Task-6 deterministic path. Threaded by runEngine only when the flag is on.
  connectedTools?: Array<{ catalogKey: string; actionsDerivedAt: Date | null }>,
): string {
  const profileHash = sha256(
    JSON.stringify({ annualGoals: profile.annualGoals, challenges: profile.challenges }),
  );
  const integrationFingerprint = Array.from(
    new Set([
      ...integrations.map((i) => i.integrationType as string),
      ...(github ? ["github"] : []),
    ]),
  )
    .sort()
    .join(",");
  const posthogProjectId =
    (integrations.find((i) => i.integrationType === "posthog")
      ?.configuration as { posthogProjectId?: string } | null)?.posthogProjectId ?? "none";

  const segments = [
    conversationId,
    profileHash,
    integrationFingerprint,
    `posthog-project:${posthogProjectId}`,
    ENGINE_VERSION,
  ];

  // IRON RULE: flag OFF → byte-identical legacy key. Only append the agentic
  // fold (flag-state + resolverVersion + catalog fingerprint) when the flag is on.
  if (isAgenticMetricReadEnabled()) {
    const catalogFingerprint = (connectedTools ?? [])
      .map((t) => `${t.catalogKey}:${t.actionsDerivedAt ? t.actionsDerivedAt.toISOString() : "none"}`)
      .sort()
      .join(",");
    segments.push("agentic:on", `resolver:${RESOLVER_VERSION}`, `catalog:${catalogFingerprint}`);
  }

  return sha256(segments.join("|"));
}

// ── start ───────────────────────────────────────────────────────────────────────
/**
 * Idempotent kick. Resolves the profile + active integrations + github
 * installation, computes a runKey, and either returns an already-settled /
 * still-running run (in-process OR durable) or claims a new run and fires the
 * detached work. Returns the (possibly running) status wire synchronously after
 * the claim — POST /signals/start returns immediately; GET /signals/status polls.
 */
export async function startSignalRun(
  params: { conversationId: string; userId: string; workspaceId: string },
  deps: Partial<SignalEngineDeps> = {},
): Promise<SignalStatusWire> {
  const merged: SignalEngineDeps = { ...defaultDeps, ...deps };
  const { conversationId, userId, workspaceId } = params;

  // 1. Profile from the conversation's onboarding-state messages.
  const messages = await getPulseMessages(conversationId, { limit: 100 });
  const profile = getPriorOnboardingState(
    messages as Array<{ role: string; metadata?: unknown }>,
  );

  // 2. Active integrations + github installation. Without composioApps (below
  //    Business, or moved down from it) only the connectors every tier has are
  //    read: a PostHog row left from Business is not.
  const composioApps = await workspaceHasFeature(workspaceId, "composioApps");
  const integrations = (await getWorkspaceIntegrations(workspaceId)).filter(
    (i: any) =>
      i.status === "active" && (composioApps || ["linear", "jira", "github"].includes(i.integrationType)),
  );
  const github = (await getGithubInstallationByWorkspace(workspaceId)) ?? null;

  // 2b. Per-connected-tool read context — FLAG-GATED discrete pool op (no txn).
  //     When the flag is OFF we skip the fetch entirely (no new DB call) and the
  //     runKey/buildReaders behave byte-identically to the deterministic path.
  const connectedTools: ConnectedReadContext[] = composioApps && isAgenticMetricReadEnabled()
    ? await getConnectedReadContext(workspaceId).catch((err) => {
        warn("getConnectedReadContext failed")(err);
        return [] as ConnectedReadContext[];
      })
    : [];

  // 3. runKey identity. (connectedTools only enters the key when the flag is on.)
  const runKey = computeRunKey(conversationId, profile, integrations, github, connectedTools);

  // 4. Idempotency — in-process first (non-expired matching run → return early).
  const mem = runs.get(conversationId);
  if (
    mem &&
    mem.runKey === runKey &&
    !(mem.status === "running" && Date.now() - mem.startedAt > RUN_LEASE_MS)
  ) {
    return toWire(mem);
  }

  // 5. Claim — synchronous in-process placeholder set HERE, BEFORE any await,
  //    to close the await-gap race. JS is single-threaded: two callers that both
  //    pass step 4 will execute synchronously up to this set; the second caller,
  //    when it resumes after any subsequent await, will see the first caller's
  //    placeholder and return early (above). This prevents the double-run.
  const startedAtMs = Date.now();
  runs.set(conversationId, { runKey, status: "running", cards: [], agenticReads: [], startedAt: startedAtMs });

  // 4b. Durable check AFTER claiming — seed from a matching persisted run if
  //     valid (cache hit). If the durable run is non-expired for this runKey,
  //     overwrite the placeholder and return the durable state (no re-run needed).
  const persisted = await getOnboardingSignalRun(conversationId);
  if (persisted && persisted.runKey === runKey) {
    const persistedStartedAtMs = persisted.startedAt
      ? Date.parse(persisted.startedAt)
      : 0;
    const leaseExpired =
      persisted.status === "running" &&
      Date.now() - persistedStartedAtMs > RUN_LEASE_MS;
    if (!leaseExpired) {
      runs.set(conversationId, {
        runKey,
        status: persisted.status,
        cards: persisted.cards,
        agenticReads: persisted.agenticReads ?? [],
        startedAt: persistedStartedAtMs || startedAtMs,
      });
      return { status: persisted.status, cards: persisted.cards, agenticReads: persisted.agenticReads ?? [] };
    }
    // else: wedged running lease → fall through to reclaim (placeholder stands).
  }

  // Best-effort durable claim. A missing assistant message makes the durable
  // save throw; we log + continue with the in-memory run only.
  await saveOnboardingSignalRun(conversationId, {
    runKey,
    status: "running",
    cards: [],
    startedAt: new Date(startedAtMs).toISOString(),
  }).catch(warn(`durable claim failed for ${conversationId}`));

  // 6. Detached run — NO db.transaction around the reads or the model call.
  const p = runEngine(
    { conversationId, userId, workspaceId, runKey, startedAtMs, profile, integrations, github, connectedTools },
    merged,
  ).catch((err) => console.warn("[signal-engine] run failed for", conversationId, err));
  inFlight.set(conversationId, p);
  void p;

  // 7. Initial running wire.
  return { status: "running", cards: [] };
}

// ── the actual work (detached; discrete pool ops only) ─────────────────────────
async function runEngine(
  ctx: {
    conversationId: string;
    userId: string;
    workspaceId: string;
    runKey: string;
    startedAtMs: number;
    profile: { annualGoals: string[] | null; challenges: string[] | null };
    integrations: any[];
    github: { installationId: string; accountLogin: string; accountType: string } | null;
    connectedTools: ConnectedReadContext[];
  },
  deps: SignalEngineDeps,
): Promise<void> {
  const { conversationId, userId, workspaceId, runKey, startedAtMs, profile, integrations, github, connectedTools } =
    ctx;

  // ── reads (fail-isolated, no transaction) ──
  // Parse read-INDEPENDENT goal intents BEFORE building readers (the agentic
  // reader path needs them to know which metrics to resolve). parseGoalIntents is
  // pure (no DB, no LLM) so this is always safe. NOTE: parseGoals (below) still
  // runs AFTER reads — it reconciles against the deterministic connectedMetrics.
  const goalIntents = parseGoalIntents(profile.annualGoals ?? []);
  const readers = deps.buildReaders({
    workspaceId,
    integrations,
    github,
    goalIntents,
    connectedTools,
    checkTokenBudget: deps.checkTokenBudget,
    userId,
    consumeTokens: deps.consumeTokens,
  });
  const bundle = await deps.runSourceReads(readers, { now: deps.now() });

  const okSources = Object.values(bundle.sources).filter((s) => s.read === "ok");

  // Metric keys present across ok sources (drives goal matching).
  const connectedMetrics = Array.from(
    new Set(okSources.flatMap((s) => (s.metrics ?? []).map((m) => m.key))),
  );

  // ── detectors → candidates ──
  const goals = parseGoals(profile.annualGoals ?? [], connectedMetrics);
  const okIssueSources = okSources
    .filter((s) => (s.issues?.length ?? 0) > 0)
    .map((s) => s.source);

  const candidates: CandidateSignal[] = [
    ...detectUnownedWork(bundle, { sources: okIssueSources }),
    ...detectStaleHighActivity(bundle, {
      windowDays: DETECTOR_WINDOW_DAYS,
      minActivity: DETECTOR_MIN_ACTIVITY,
      // github takes part since its closed read landed; the detector leaves out
      // any source whose closed items were not read in full (closedItemsRead).
      sources: okIssueSources,
    }),
    ...detectGoalPace(bundle, goals),
  ].filter((c) => c.confidence >= CONFIDENCE_FLOOR);

  const ranked = rankCandidates(candidates, { cap: CARD_CAP });

  // Read summary for the honest-floor / narration grounding.
  const dataPoints = okSources.reduce(
    (sum, s) => sum + (s.issues?.length ?? 0) + (s.metrics?.length ?? 0),
    0,
  );
  const readSummary = { dataPoints, toolCount: okSources.length };

  // Collect agentic reads BEFORE the branch so BOTH done-empty and done-with-signals carry them.
  const agenticReads = collectAgenticReads(okSources);

  // ── branch ──
  let status: SignalRunStatus;
  let cards: SignalCardWire[];

  if (ranked.length === 0) {
    status = "done-empty";
    cards = [];
  } else {
    // Budget gate BEFORE any model call.
    const budget = await deps.checkTokenBudget(workspaceId);
    if (budget.allowed) {
      const { cards: narrated, usage } = await deps.narrateCards(ranked, {
        profile,
        readSummary,
        deps: undefined, // resolve via the provider seam (getModelClient("engine"))
        workspaceId,
      });
      // Charge AFTER the call, with userId.
      await deps
        .consumeTokens({
          workspaceId,
          userId,
          model: "engine",
          requestType: "onboarding_signal_narration",
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
        })
        .catch(warn(`consumeTokens failed for ${conversationId}`));
      cards = narrated.map((c) => ({
        type: c.type,
        sourceLabel: c.sourceLabel,
        prose: c.prose,
      }));
    } else {
      // Budget-denied → deterministic, honest fallback (NO Sonnet, NO charge).
      cards = ranked.map((c) => ({
        type: c.type,
        sourceLabel: prettySourceLabel(c.sources[0] ?? ""),
        prose: c.computedClaim,
      }));
    }
    status = "done-with-signals";
  }

  // ── settle: in-process + durable (discrete op) ──
  // F-E: a project change may have spawned a newer run; don't let this (possibly
  // stale) detached run overwrite it.
  if (runs.get(conversationId)?.runKey !== runKey) {
    inFlight.delete(conversationId);
    return;
  }
  const settled: RunState = { runKey, status, cards, agenticReads, startedAt: startedAtMs };
  runs.set(conversationId, settled);
  const computedAt = deps.now().toISOString();
  // Every number an ok source read, both origins, for the draft's baselines. A
  // provisional recipe (Stripe's assumed payload shape) never becomes a baseline.
  const metricReads: MetricRead[] = okSources.flatMap((s) =>
    (s.metrics ?? [])
      .filter((m) => m.origin === "agentic" || !METRIC_RECIPES[m.key]?.provisional)
      .map((m) => ({
        tool: s.source,
        metricKey: m.key,
        label: agenticMetricLabel(m.key),
        value: m.value,
        unit: m.unit as MetricRead["unit"],
        origin: m.origin ?? "deterministic",
        readAt: computedAt,
      })),
  );
  await saveOnboardingSignalRun(conversationId, {
    runKey,
    status,
    cards,
    agenticReads,
    metricReads,
    startedAt: new Date(startedAtMs).toISOString(),
    computedAt,
  }).catch(warn(`durable settle failed for ${conversationId}`));

  // Evict the inFlight entry so resolved promises don't accumulate.
  inFlight.delete(conversationId);
}

// ── status read ─────────────────────────────────────────────────────────────────
/**
 * Poll the run status. In-process first; else reconstruct from the durable
 * persistence (process restart / different instance); else null (no run yet).
 */
export async function getSignalStatus(
  conversationId: string,
): Promise<SignalStatusWire | null> {
  const mem = runs.get(conversationId);
  if (mem) return toWire(mem);
  const persisted = await getOnboardingSignalRun(conversationId);
  if (persisted) return { status: persisted.status, cards: persisted.cards, agenticReads: persisted.agenticReads ?? [] };
  return null;
}

// ── test helpers (mirror reading-sampler) ───────────────────────────────────────
/** Test-only: clear the module-level run maps so each test starts clean. */
export function __resetSignalRuns(): void {
  runs.clear();
  inFlight.clear();
}

/** Test-only: await the detached run (the request path never awaits it). */
export function __awaitSignalRun(conversationId: string): Promise<void> {
  return inFlight.get(conversationId) ?? Promise.resolve();
}
