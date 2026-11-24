// Real-DB persistence-seam suite for the signal-engine run orchestrator.
//
// Harness idioms mirror server/lib/onboarding/signal-persistence.test.ts:
//   • db / pool imported via "../../db" — bypasses the vitest alias (→ stub) and
//     gives us a live Postgres connection.
//   • We also mock the db-stub module so server/storage.ts (which imports "./db",
//     aliased to the stub) picks up the real connection too.
//   • Fixture rows are workspace-scoped with randomUUID() ids; afterAll deletes in
//     FK-safe order.
//   • All engine DEPS are INJECTED (reads/narration/budget/now) so no live API is
//     hit — only the persistence seam (save/get on pulse_messages) is real.

import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "crypto";

// ── 1. Route storage.ts's "./db" (alias → stub) to the real DB ───────────────
vi.mock("../dashboard/__mocks__/db-stub", async () => {
  return await import("../../db");
});

// ── 1b. Mock the agentic-resolver collaborators so the buildReaders unit suite
//        (below) never hits Anthropic/Composio or the DB. These mocks are inert
//        for the real-DB persistence-seam tests (they never walk the agentic
//        path), so flag-off behavior stays byte-identical. ────────────────────
const resolveMetricMock = vi.fn();
const upsertReadGapMock = vi.fn(async () => {});
vi.mock("./metric-resolver", () => ({
  RESOLVER_VERSION: "v1",
  resolveMetric: (...args: unknown[]) => resolveMetricMock(...args),
  defaultPhase1: vi.fn(),
  defaultPhase2: vi.fn(),
}));
vi.mock("./gap-store", () => ({
  upsertReadGap: (...args: unknown[]) => upsertReadGapMock(...args),
}));

// ── 1c. The two GitHub reads behind the default github reader (no live GitHub).
const listWorkspaceOpenIssuesMock = vi.fn();
const listWorkspaceClosedItemsMock = vi.fn();
vi.mock("../integrations/github-app/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../integrations/github-app/client")>()),
  listWorkspaceOpenIssues: (...args: unknown[]) => listWorkspaceOpenIssuesMock(...args),
  listWorkspaceClosedItems: (...args: unknown[]) => listWorkspaceClosedItemsMock(...args),
}));

// ── 2. Real db + pool (bypass path — not aliased) ────────────────────────────
import { db, pool } from "../../db";

// ── 3. Schema tables for direct fixture inserts ───────────────────────────────
import {
  workspaces,
  users,
  pulseConversations,
  pulseMessages,
  integrations,
} from "../../../shared/schema";

// ── 4. SUT + persistence reader ──────────────────────────────────────────────
import {
  startSignalRun,
  getSignalStatus,
  __resetSignalRuns,
  __awaitSignalRun,
  defaultBuildReaders,
  collectAgenticReads,
  MAX_AGENTIC_RESOLUTIONS,
  type SignalEngineDeps,
} from "./signal-engine";
import type { ParsedGoalIntent } from "./goal-interpret";
import { getOnboardingSignalRun, saveOnboardingSignalRun } from "../../storage";
import { runSourceReads as realRunSourceReads } from "./signal-reads";
import type { SourceRead, WorkspaceReadBundle } from "./signal-reads";
import type { CandidateSignal } from "./detectors/types";

import { eq } from "drizzle-orm";
import { isCloud } from "../../test-support/edition";

// ─────────────────────────────────────────────────────────────────────────────
// Fixture IDs — workspace-scoped; afterAll deletes by id in FK-safe order.
// ─────────────────────────────────────────────────────────────────────────────
const suffix = randomUUID().slice(-8);
const WS_ID = `se-ws-${suffix}`;
const USR_ID = `se-usr-${suffix}`;
// Two more workspaces holding PostHog, Linear and Jira rows, one per tier side of
// composioApps (WS_ID keeps no integrations: test (e) hashes its runKey by hand).
const WS_FREE = `se-free-${suffix}`;
const WS_BIZ = `se-biz-${suffix}`;

// Each test gets its own conversation so module-level `runs` and DB metadata stay
// isolated (we __resetSignalRuns in beforeEach for the in-process map).
async function seedConversationWithAssistantMessage(opts?: {
  annualGoals?: string[];
  workspaceId?: string;
}): Promise<string> {
  const convId = randomUUID();
  await db.insert(pulseConversations).values({
    id: convId,
    workspaceId: opts?.workspaceId ?? WS_ID,
    userId: USR_ID,
    phase: "onboarding",
  });
  await db.insert(pulseMessages).values({
    conversationId: convId,
    role: "assistant",
    content: "Welcome to onboarding!",
    metadata: {
      onboardingState: {
        annualGoals: opts?.annualGoals ?? null,
        challenges: null,
      },
    },
  });
  return convId;
}

// ── canned bundle helpers (injected reads) ───────────────────────────────────
// A bundle with one ok Linear source carrying in-flight unowned issues → the
// unownedWork detector emits a high-confidence drift candidate.
function bundleWithUnownedIssues(now: Date): WorkspaceReadBundle {
  const linear: SourceRead = {
    source: "linear",
    read: "ok",
    issues: [
      { id: "i1", assignee: null, state: "started", closedOrMerged: false, updatedAt: now.toISOString(), projectId: "p1" },
      { id: "i2", assignee: null, state: "started", closedOrMerged: false, updatedAt: now.toISOString(), projectId: "p1" },
      { id: "i3", assignee: null, state: "started", closedOrMerged: false, updatedAt: now.toISOString(), projectId: "p1" },
      { id: "i4", assignee: "alice", state: "started", closedOrMerged: false, updatedAt: now.toISOString(), projectId: "p1" },
    ],
  };
  return { sources: { linear }, now };
}

function emptyBundle(now: Date): WorkspaceReadBundle {
  return { sources: {}, now };
}

// ── lifecycle ─────────────────────────────────────────────────────────────────
beforeAll(async () => {
  await db.insert(workspaces).values({
    id: WS_ID,
    name: `SE Test Workspace ${suffix}`,
    slug: `se-ws-${suffix}`,
    plan: "free",
  } as any);
  await db.insert(users).values({
    id: USR_ID,
    email: `se-${suffix}@test.invalid`,
    fullName: `SE User ${suffix}`,
    workspaceId: WS_ID,
  } as any);
  // The public copy's integration catalog has no PostHog row to point at.
  if (isCloud) for (const [id, subscriptionTier] of [[WS_FREE, "free"], [WS_BIZ, "pro_plus"]] as const) {
    await db.insert(workspaces).values({ id, name: `SE ${id}`, slug: id, plan: subscriptionTier, subscriptionTier } as any);
    await db.insert(integrations).values([
      { workspaceId: id, integrationType: "posthog", credentials: {}, configuration: { posthogProjectId: "proj-1" } },
      { workspaceId: id, integrationType: "linear", credentials: {} },
      { workspaceId: id, integrationType: "jira", credentials: {} },
    ]);
  }
});

afterAll(async () => {
  for (const ws of [WS_ID, WS_FREE, WS_BIZ]) {
    const convs = await db
      .select({ id: pulseConversations.id })
      .from(pulseConversations)
      .where(eq(pulseConversations.workspaceId, ws));
    for (const conv of convs) {
      await db.delete(pulseMessages).where(eq(pulseMessages.conversationId, conv.id));
    }
    await db.delete(pulseConversations).where(eq(pulseConversations.workspaceId, ws));
    await db.delete(integrations).where(eq(integrations.workspaceId, ws));
  }
  await db.delete(users).where(eq(users.id, USR_ID));
  for (const ws of [WS_ID, WS_FREE, WS_BIZ]) await db.delete(workspaces).where(eq(workspaces.id, ws));
  await pool.end();
});

beforeEach(() => {
  __resetSignalRuns();
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────
describe("signal-engine (real DB persistence seam, injected deps)", () => {
  it("(a) start → done-with-signals persists + reconstructs; consumeTokens called once", async () => {
    const conversationId = await seedConversationWithAssistantMessage();

    const now = new Date("2026-06-01T00:00:00.000Z");
    const runSourceReads = vi.fn(async () => bundleWithUnownedIssues(now));
    const narrateCards = vi.fn(async () => ({
      cards: [{ detector: "unownedWork", type: "drift" as const, sourceLabel: "Linear", prose: "Some unowned work is piling up." }],
      usage: { promptTokens: 10, completionTokens: 20 },
    }));
    const checkTokenBudget = vi.fn(async () => ({ allowed: true }) as any);
    const consumeTokens = vi.fn(async () => ({}) as any);

    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: runSourceReads as any,
      narrateCards: narrateCards as any,
      checkTokenBudget,
      consumeTokens,
      now: () => now,
    };

    const initial = await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    expect(initial.status).toBe("running");

    await __awaitSignalRun(conversationId);

    const persisted = await getOnboardingSignalRun(conversationId);
    expect(persisted?.status).toBe("done-with-signals");
    expect(persisted?.cards).toHaveLength(1);
    expect(persisted?.cards[0]).toMatchObject({ type: "drift", sourceLabel: "Linear" });

    expect(consumeTokens).toHaveBeenCalledTimes(1);
    expect(consumeTokens).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USR_ID, model: "engine", workspaceId: WS_ID }),
    );

    // getSignalStatus returns the same settled state.
    const status = await getSignalStatus(conversationId);
    expect(status?.status).toBe("done-with-signals");
    expect(status?.cards).toHaveLength(1);
  });

  it("(b) idempotent same runKey returns cached — reads/narration run only once", async () => {
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");
    const runSourceReads = vi.fn(async () => bundleWithUnownedIssues(now));
    const narrateCards = vi.fn(async () => ({
      cards: [{ detector: "unownedWork", type: "drift" as const, sourceLabel: "Linear", prose: "x" }],
      usage: { promptTokens: 1, completionTokens: 1 },
    }));
    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: runSourceReads as any,
      narrateCards: narrateCards as any,
      checkTokenBudget: (async () => ({ allowed: true })) as any,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    };

    await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    await __awaitSignalRun(conversationId);

    // Second call with identical params → served from cache, no re-run.
    const second = await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    expect(second.status).toBe("done-with-signals");
    await __awaitSignalRun(conversationId);

    expect(runSourceReads).toHaveBeenCalledTimes(1);
    expect(narrateCards).toHaveBeenCalledTimes(1);
  });

  it("(c) over budget → deterministic computedClaim fallback, NO narration, NO charge", async () => {
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");
    const narrateCards = vi.fn(async () => ({ cards: [], usage: { promptTokens: 0, completionTokens: 0 } }));
    const consumeTokens = vi.fn(async () => ({}) as any);

    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: (async () => bundleWithUnownedIssues(now)) as any,
      narrateCards: narrateCards as any,
      checkTokenBudget: (async () => ({ allowed: false })) as any,
      consumeTokens,
      now: () => now,
    };

    await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    await __awaitSignalRun(conversationId);

    const persisted = await getOnboardingSignalRun(conversationId);
    expect(persisted?.status).toBe("done-with-signals");
    expect((persisted?.cards.length ?? 0)).toBeGreaterThan(0);

    // Compute the expected candidate(s) deterministically to assert prose == computedClaim.
    const { detectUnownedWork } = await import("./detectors/unowned-work");
    const expected = detectUnownedWork(bundleWithUnownedIssues(now), { sources: ["linear"] }) as CandidateSignal[];
    expect(persisted?.cards[0].prose).toBe(expected[0].computedClaim);

    expect(narrateCards).not.toHaveBeenCalled();
    expect(consumeTokens).not.toHaveBeenCalled();
  });

  it("github takes part in staleHighActivity when its closed items were read, and is left out when they were not", async () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    // Six owned open issues in one repo, nothing closed: only staleHighActivity can fire.
    const githubBundle = (closedItemsRead: boolean): WorkspaceReadBundle => ({
      now,
      sources: {
        github: {
          source: "github",
          read: "ok",
          closedItemsRead,
          issues: Array.from({ length: 6 }, (_, i) => ({
            id: `gh-${i}`, assignee: "alice", state: "open", closedOrMerged: false, updatedAt: now.toISOString(), projectId: "api",
          })),
        },
      },
    });
    const run = async (closedItemsRead: boolean) => {
      const conversationId = await seedConversationWithAssistantMessage();
      await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, {
        runSourceReads: (async () => githubBundle(closedItemsRead)) as any,
        checkTokenBudget: (async () => ({ allowed: false })) as any, // deterministic prose, no model
        consumeTokens: (async () => ({})) as any,
        now: () => now,
      });
      await __awaitSignalRun(conversationId);
      return getOnboardingSignalRun(conversationId);
    };

    const read = await run(true);
    expect(read?.status).toBe("done-with-signals");
    expect(read?.cards).toHaveLength(1);
    expect(read?.cards[0]).toMatchObject({ sourceLabel: "GitHub", prose: "6 items active, 0 closed in 14 days" });

    const notRead = await run(false);
    expect(notRead?.status).toBe("done-empty");
    expect(notRead?.cards).toEqual([]);
  });

  it("(d) zero candidates → done-empty, cards [], narrateCards NOT called", async () => {
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");
    const narrateCards = vi.fn(async () => ({ cards: [], usage: { promptTokens: 0, completionTokens: 0 } }));
    const checkTokenBudget = vi.fn(async () => ({ allowed: true }) as any);

    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: (async () => emptyBundle(now)) as any,
      narrateCards: narrateCards as any,
      checkTokenBudget,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    };

    await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    await __awaitSignalRun(conversationId);

    const persisted = await getOnboardingSignalRun(conversationId);
    expect(persisted?.status).toBe("done-empty");
    expect(persisted?.cards).toHaveLength(0);
    expect(narrateCards).not.toHaveBeenCalled();
  });

  it("(e) crash leaves a TTL-expirable running (lease) → reclaims and re-runs", async () => {
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");

    // Pre-persist a wedged `running` run with the SAME runKey inputs but an OLD
    // startedAt (older than RUN_LEASE_MS). With no integrations + no goals, the
    // engine's runKey is deterministic for this conversation; compute it the same
    // way the engine does by letting the engine claim — but here we seed first.
    const RUN_LEASE_MS = 10 * 60 * 1000;
    const { createHash } = await import("node:crypto");
    const profileHash = createHash("sha256")
      .update(JSON.stringify({ annualGoals: null, challenges: null }))
      .digest("hex");
    // No active integrations + no github → integrationFingerprint = "".
    const runKey = createHash("sha256")
      .update([conversationId, profileHash, "", "v2"].join("|"))
      .digest("hex");

    const oldStartedAt = new Date(Date.now() - RUN_LEASE_MS - 1000).toISOString();
    await saveOnboardingSignalRun(conversationId, {
      runKey,
      status: "running",
      cards: [],
      startedAt: oldStartedAt,
    });

    const runSourceReads = vi.fn(async () => bundleWithUnownedIssues(now));
    const narrateCards = vi.fn(async () => ({
      cards: [{ detector: "unownedWork", type: "drift" as const, sourceLabel: "Linear", prose: "reclaimed" }],
      usage: { promptTokens: 2, completionTokens: 3 },
    }));

    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: runSourceReads as any,
      narrateCards: narrateCards as any,
      checkTokenBudget: (async () => ({ allowed: true })) as any,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    };

    const res = await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    // It must RECLAIM (run again), not return the stale running unchanged.
    expect(res.status).toBe("running");
    await __awaitSignalRun(conversationId);

    expect(runSourceReads).toHaveBeenCalledTimes(1);
    expect(narrateCards).toHaveBeenCalledTimes(1);

    const persisted = await getOnboardingSignalRun(conversationId);
    expect(persisted?.status).toBe("done-with-signals");
    expect(persisted?.cards).toHaveLength(1);
  });

  it("(f) concurrent double-start on a cold conversation fires runSourceReads exactly ONCE (idempotency race fix)", async () => {
    // This test verifies that the in-process claim (runs.set) happens BEFORE any
    // await inside startSignalRun, so that a second concurrent caller sees the
    // first's placeholder and returns early without launching a second runEngine.
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");

    const runSourceReads = vi.fn(async () => bundleWithUnownedIssues(now));
    const narrateCards = vi.fn(async () => ({
      cards: [{ detector: "unownedWork", type: "drift" as const, sourceLabel: "Linear", prose: "once only" }],
      usage: { promptTokens: 5, completionTokens: 10 },
    }));

    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: runSourceReads as any,
      narrateCards: narrateCards as any,
      checkTokenBudget: (async () => ({ allowed: true })) as any,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    };

    // Fire both startSignalRun calls concurrently on a cold conversation.
    const [first, second] = await Promise.all([
      startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps),
      startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps),
    ]);

    // The first returns "running" (claimed the slot). The second may return either
    // "running" (saw the placeholder before the run settled) or "done-with-signals"
    // (the run already settled by the time the second caller reached step 4 — this
    // is a valid cache-hit, not a double-run). Either way is correct.
    expect(["running", "done-with-signals"]).toContain(first.status);
    expect(["running", "done-with-signals"]).toContain(second.status);

    await __awaitSignalRun(conversationId);

    // Critical: only ONE runEngine ran — runSourceReads called exactly once.
    // Without the race fix (claim after durable-check), both concurrent callers
    // would both pass the in-process check AND both await the durable check before
    // either sets the placeholder → two independent runEngine invocations.
    expect(runSourceReads).toHaveBeenCalledTimes(1);
    expect(narrateCards).toHaveBeenCalledTimes(1);
  });

  it("(g) cold-path getSignalStatus reconstructs from DB after in-process state is evicted", async () => {
    // Proves the durable reconstruction path: after a settled run is evicted from
    // the in-process map via __resetSignalRuns, getSignalStatus still returns the
    // correct status by reading from the DB.
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");

    const deps: Partial<SignalEngineDeps> = {
      runSourceReads: (async () => bundleWithUnownedIssues(now)) as any,
      narrateCards: vi.fn(async () => ({
        cards: [{ detector: "unownedWork", type: "drift" as const, sourceLabel: "Linear", prose: "cold path" }],
        usage: { promptTokens: 3, completionTokens: 6 },
      })) as any,
      checkTokenBudget: (async () => ({ allowed: true })) as any,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    };

    await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps);
    await __awaitSignalRun(conversationId);

    // Evict all in-process state to simulate a process restart / new instance.
    __resetSignalRuns();

    // getSignalStatus must reconstruct from DB (not from the now-empty runs map).
    const status = await getSignalStatus(conversationId);
    expect(status).not.toBeNull();
    expect(status?.status).toBe("done-with-signals");
    expect(status?.cards).toHaveLength(1);
    expect(status?.cards[0].prose).toBe("cold path");
  });

  it("(h) reader throws → run still settles to done-empty (no crash)", async () => {
    // Proves fail-isolation: when the only source reader throws, runSourceReads
    // absorbs the error (per its contract), and the engine still settles cleanly
    // to "done-empty" (no candidates → no narration → no crash).
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-06-01T00:00:00.000Z");

    // A single-reader builder whose reader always throws.
    const throwingReader = async () => { throw new Error("network down"); };
    (throwingReader as any).sourceName = "jira";

    const narrateCards = vi.fn(async () => ({ cards: [], usage: { promptTokens: 0, completionTokens: 0 } }));

    const deps: Partial<SignalEngineDeps> = {
      // Use the REAL runSourceReads so its per-source error isolation executes.
      runSourceReads: realRunSourceReads as any,
      buildReaders: () => [throwingReader as any],
      narrateCards: narrateCards as any,
      checkTokenBudget: (async () => ({ allowed: true })) as any,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    };

    // Must not reject.
    await expect(
      startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, deps),
    ).resolves.toMatchObject({ status: "running" });

    await __awaitSignalRun(conversationId);

    const persisted = await getOnboardingSignalRun(conversationId);
    // The only source failed → no ok sources → no candidates → done-empty.
    expect(persisted?.status).toBe("done-empty");
    expect(persisted?.cards).toHaveLength(0);
    // Narration never called (no candidates).
    expect(narrateCards).not.toHaveBeenCalled();
  });

  it("saves every ok metric of both origins in metricReads with readAt; a provisional recipe and a failed source give none", async () => {
    const conversationId = await seedConversationWithAssistantMessage();
    const now = new Date("2026-11-13T09:12:41.000Z");
    const bundle: WorkspaceReadBundle = {
      now,
      sources: {
        posthog: { source: "posthog", read: "ok", metrics: [{ key: "wau", value: 31, unit: "count", origin: "deterministic", priority: 100 }] },
        // An agentic MRR is a validated read: only the provisional Stripe recipe is skipped.
        chargebee: { source: "chargebee", read: "ok", metrics: [{ key: "mrr", value: 42000, unit: "usd", origin: "agentic", priority: 50 }] },
        stripe: { source: "stripe", read: "ok", metrics: [{ key: "mrr", value: 41000, unit: "usd", origin: "deterministic", priority: 100 }] },
        mixpanel: { source: "mixpanel", read: "failed", metrics: [{ key: "dau", value: 7, unit: "count", origin: "agentic", priority: 50 }] },
      },
    };
    await startSignalRun({ conversationId, userId: USR_ID, workspaceId: WS_ID }, {
      runSourceReads: (async () => bundle) as any,
      checkTokenBudget: (async () => ({ allowed: false })) as any,
      consumeTokens: (async () => ({})) as any,
      now: () => now,
    });
    await __awaitSignalRun(conversationId);

    const persisted = await getOnboardingSignalRun(conversationId);
    // No goal states a target, so no card: the reads are kept on a done-empty run too.
    expect(persisted?.status).toBe("done-empty");
    expect(persisted?.metricReads).toEqual([
      { tool: "posthog", metricKey: "wau", label: "Weekly active users", value: 31, unit: "count", origin: "deterministic", readAt: "2026-11-13T09:12:41.000Z" },
      { tool: "chargebee", metricKey: "mrr", label: "Monthly recurring revenue", value: 42000, unit: "usd", origin: "agentic", readAt: "2026-11-13T09:12:41.000Z" },
    ]);
    // Persisted only: not on the status wire, in memory or rebuilt from the DB.
    expect(await getSignalStatus(conversationId)).not.toHaveProperty("metricReads");
    __resetSignalRuns();
    expect(await getSignalStatus(conversationId)).not.toHaveProperty("metricReads");
  });

  it.runIf(isCloud)("without composioApps reads only Linear, Jira and GitHub: no PostHog row and no connected tools reach buildReaders", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true"; // so connectedTools would be fetched
    try {
      const now = new Date("2026-11-13T09:12:41.000Z");
      const readerCtx = async (workspaceId: string) => {
        const conversationId = await seedConversationWithAssistantMessage({ workspaceId });
        const buildReaders = vi.fn((_ctx: Parameters<SignalEngineDeps["buildReaders"]>[0]) => []);
        await startSignalRun({ conversationId, userId: USR_ID, workspaceId }, {
          buildReaders,
          runSourceReads: (async () => emptyBundle(now)) as any,
          checkTokenBudget: (async () => ({ allowed: false })) as any,
          consumeTokens: (async () => ({})) as any,
          now: () => now,
        });
        await __awaitSignalRun(conversationId);
        const ctx = buildReaders.mock.calls[0][0];
        return {
          integrations: ctx.integrations.map((i) => i.integrationType).sort(),
          connectedTools: (ctx.connectedTools ?? []).map((t) => t.catalogKey).sort(),
        };
      };

      expect(await readerCtx(WS_FREE)).toEqual({ integrations: ["jira", "linear"], connectedTools: [] });
      // Control: the same rows on Business all reach the readers.
      expect(await readerCtx(WS_BIZ)).toEqual({
        integrations: ["jira", "linear", "posthog"],
        connectedTools: ["jira", "linear", "posthog"],
      });
    } finally {
      delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// defaultBuildReaders — agentic reader unit suite (Task 6, no DB, mocks only).
// Exercises the agentic branch of the default reader builder directly: the flag
// gate, the per-run cap, validated → ScalarMetric{origin:"agentic"}, provisional
// → no metric + gap, gap → no metric + mapped gap reason, and the budget gate.
// ─────────────────────────────────────────────────────────────────────────────
describe("defaultBuildReaders – agentic readers (flag-gated)", () => {
  const allowedBudget = (async () => ({ allowed: true })) as any;

  const goalIntents: ParsedGoalIntent[] = [
    { phrase: "grow WAU to 10k", metricKey: "wau", target: { value: 10_000, unit: "count" }, direction: "increase" },
  ];
  // amplitude: analytics category, no deterministic recipe, has an allowlisted read action.
  const connectedTools = [
    {
      catalogKey: "amplitude",
      category: "analytics",
      supportedActions: [
        { paceToolName: "amp_active", composioActionName: "AMPLITUDE_GET_ACTIVE_USERS", requiresApproval: false },
      ],
      actionsDerivedAt: new Date("2026-06-01T00:00:00Z"),
    },
  ];

  function ctx(overrides: Record<string, unknown> = {}) {
    return {
      workspaceId: "ws-agentic",
      integrations: [{ integrationType: "amplitude" }],
      github: null,
      goalIntents,
      connectedTools,
      checkTokenBudget: allowedBudget,
      ...overrides,
    } as any;
  }

  beforeEach(() => {
    resolveMetricMock.mockReset();
    upsertReadGapMock.mockReset();
    upsertReadGapMock.mockResolvedValue(undefined);
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
  });

  afterAll(() => {
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
  });

  it("emits NO agentic readers when the flag is OFF", () => {
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
    const readers = defaultBuildReaders(ctx());
    // No deterministic recipe applies (amplitude has none) → with flag off, zero readers.
    const names = readers.map((r) => (r as any).sourceName);
    expect(names).not.toContain("amplitude");
    expect(readers).toHaveLength(0);
  });

  it("consumeTokens is NOT called for agentic reads when flag is OFF (flag-off byte-identical)", async () => {
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
    const consumeTokens = vi.fn(async () => ({}) as any);
    const readers = defaultBuildReaders(ctx({ consumeTokens, userId: "usr-agentic" }));
    // With flag OFF there are no agentic readers → consumeTokens never called.
    const agenticReaders = readers.filter((r) => (r as any).agentic === true);
    expect(agenticReaders).toHaveLength(0);
    expect(consumeTokens).not.toHaveBeenCalled();
  });

  it("produces a ScalarMetric{origin:'agentic'} when flag on + uncovered tool + resolveMetric returns validated", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    resolveMetricMock.mockResolvedValue({
      ok: true,
      value: 4321,
      unit: "count",
      confidence: "validated",
      provenance: {} as any,
      usage: { promptTokens: 20, completionTokens: 10 },
    });
    const consumeTokens = vi.fn(async () => ({}) as any);
    const readers = defaultBuildReaders(ctx({ consumeTokens, userId: "usr-agentic" }));
    const amp = readers.find((r) => (r as any).sourceName === "amplitude");
    expect(amp).toBeDefined();
    const read = await amp!();
    expect(read).toEqual({
      source: "amplitude",
      read: "ok",
      metrics: [{ key: "wau", value: 4321, unit: "count", origin: "agentic", priority: 50 }],
    });
    expect(upsertReadGapMock).not.toHaveBeenCalled();
    // Token metering: consumeTokens must be called once with the resolver usage.
    expect(consumeTokens).toHaveBeenCalledTimes(1);
    expect(consumeTokens).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-agentic",
        userId: "usr-agentic",
        model: "engine",
        requestType: "onboarding_metric_resolution",
        promptTokens: 20,
        completionTokens: 10,
      }),
    );
  });

  it("provisional → anchors NOTHING and writes an 'ambiguous' read gap", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    resolveMetricMock.mockResolvedValue({
      ok: true,
      value: 99,
      unit: "count",
      confidence: "provisional",
      provenance: {} as any,
    });
    const readers = defaultBuildReaders(ctx());
    const amp = readers.find((r) => (r as any).sourceName === "amplitude")!;
    const read = await amp();
    expect(read).toEqual({ source: "amplitude", read: "ok", metrics: [] });
    expect(upsertReadGapMock).toHaveBeenCalledTimes(1);
    expect(upsertReadGapMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-agentic",
        dataType: "metric",
        tool: "amplitude",
        targetKey: "wau",
        reason: "ambiguous",
        resolverVersion: "v1",
        contextJson: expect.objectContaining({ resolverReason: "provisional", provisionalValue: 99 }),
      }),
    );
  });

  it("gap (!ok) maps non_scalar → ambiguous and writes a gap with the resolver reason", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    resolveMetricMock.mockResolvedValue({ ok: false, reason: "non_scalar" });
    const readers = defaultBuildReaders(ctx());
    const amp = readers.find((r) => (r as any).sourceName === "amplitude")!;
    const read = await amp();
    expect(read).toEqual({ source: "amplitude", read: "ok", metrics: [] });
    expect(upsertReadGapMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tool: "amplitude",
        targetKey: "wau",
        reason: "ambiguous", // non_scalar maps to ambiguous (DB enum has no non_scalar)
        contextJson: expect.objectContaining({ resolverReason: "non_scalar" }),
      }),
    );
  });

  it("gap (!ok) passes a known DB reason through unchanged (timeout → timeout)", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    resolveMetricMock.mockResolvedValue({ ok: false, reason: "timeout" });
    const readers = defaultBuildReaders(ctx());
    const amp = readers.find((r) => (r as any).sourceName === "amplitude")!;
    await amp();
    expect(upsertReadGapMock).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "timeout", contextJson: expect.objectContaining({ resolverReason: "timeout" }) }),
    );
  });

  it("budget-denied → no resolveMetric call, no gap, just an empty ok read", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    const deniedBudget = (async () => ({ allowed: false })) as any;
    const readers = defaultBuildReaders(ctx({ checkTokenBudget: deniedBudget }));
    const amp = readers.find((r) => (r as any).sourceName === "amplitude")!;
    const read = await amp();
    expect(read).toEqual({ source: "amplitude", read: "ok", metrics: [] });
    expect(resolveMetricMock).not.toHaveBeenCalled();
    expect(upsertReadGapMock).not.toHaveBeenCalled();
  });

  it("caps total agentic resolutions per run at MAX_AGENTIC_RESOLUTIONS", async () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    resolveMetricMock.mockResolvedValue({
      ok: true,
      value: 1,
      unit: "count",
      confidence: "validated",
      provenance: {} as any,
    });
    // Two DISTINCT metricKey families so routing yields candidates from different
    // categories:
    //   wau  → analytics family → picks amplitude + mixpanel (2 analytics tools)
    //   mrr  → finance  family → picks chargebee + paddle   (2 finance tools)
    // Total unique (metricKey|tool) pairs = 4, which exceeds MAX_AGENTIC_RESOLUTIONS=3.
    // The cap is therefore the binding constraint — exactly 3 readers are built and
    // resolveMetric is called exactly 3 times (not 4). Deleting the cap counter would
    // produce 4 readers and 4 calls, making both strict-equality assertions fail.
    const capIntents: ParsedGoalIntent[] = [
      { phrase: "grow WAU to 10k", metricKey: "wau", target: { value: 10_000, unit: "count" as const }, direction: "increase" as const },
      { phrase: "grow MRR to 50k", metricKey: "mrr", target: { value: 50_000, unit: "usd" as const }, direction: "increase" as const },
    ];
    // 2 analytics tools (no deterministic recipe) + 2 finance tools (no deterministic recipe).
    // None have hasRecipe=true in RECIPE_SOURCES, so none are skipped by coveredMetricKeys.
    const capTools = [
      { catalogKey: "amplitude", category: "analytics", supportedActions: [{ paceToolName: "a", composioActionName: "AMPLITUDE_GET_ACTIVE_USERS", requiresApproval: false }], actionsDerivedAt: null },
      { catalogKey: "mixpanel",  category: "analytics", supportedActions: [{ paceToolName: "b", composioActionName: "MIXPANEL_GET_EVENTS",          requiresApproval: false }], actionsDerivedAt: null },
      { catalogKey: "chargebee", category: "finance",   supportedActions: [{ paceToolName: "c", composioActionName: "CHARGEBEE_GET_MRR",            requiresApproval: false }], actionsDerivedAt: null },
      { catalogKey: "paddle",    category: "finance",   supportedActions: [{ paceToolName: "d", composioActionName: "PADDLE_GET_MRR",               requiresApproval: false }], actionsDerivedAt: null },
    ];
    const readers = defaultBuildReaders(
      ctx({ goalIntents: capIntents, connectedTools: capTools, integrations: capTools.map((t) => ({ integrationType: t.catalogKey })) }),
    );
    const agenticReaders = readers.filter((r) => (r as any).agentic === true);
    // STRICT EQUALITY: exactly the cap (not 4), proving the counter is the binding limit.
    expect(agenticReaders.length).toBe(MAX_AGENTIC_RESOLUTIONS);

    // Run them all; resolveMetric must be called exactly the cap times (not 4).
    await Promise.all(agenticReaders.map((r) => r()));
    expect(resolveMetricMock.mock.calls.length).toBe(MAX_AGENTIC_RESOLUTIONS);
  });

  it("does NOT add an agentic reader for an intent already covered by a deterministic recipe", () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    // posthog connected (deterministic wau recipe) + amplitude connected. The wau
    // intent is covered by posthog → no agentic amplitude reader for wau.
    const readers = defaultBuildReaders(
      ctx({
        integrations: [
          { integrationType: "posthog", configuration: { posthogProjectId: "proj-1" } },
          { integrationType: "amplitude" },
        ],
        connectedTools: [
          { catalogKey: "posthog", category: "analytics", supportedActions: [], actionsDerivedAt: null },
          {
            catalogKey: "amplitude",
            category: "analytics",
            supportedActions: [
              { paceToolName: "x", composioActionName: "AMPLITUDE_GET_ACTIVE_USERS", requiresApproval: false },
            ],
            actionsDerivedAt: null,
          },
        ],
      }),
    );
    // posthog deterministic reader present; NO agentic amplitude reader.
    expect(readers.some((r) => (r as any).sourceName === "posthog")).toBe(true);
    expect(readers.some((r) => (r as any).agentic === true)).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// defaultBuildReaders: the github reader (open issues + recently closed items)
// ─────────────────────────────────────────────────────────────────────────────
describe("defaultBuildReaders - github reader", () => {
  const github = { installationId: "42", accountLogin: "acme", accountType: "Organization" };
  const item = (id: string, closedOrMerged: boolean) =>
    ({ id, assignee: null, state: closedOrMerged ? "merged" : "open", closedOrMerged, updatedAt: "2026-06-10T00:00:00Z", projectId: "api" });
  const githubReader = () => {
    const [reader] = defaultBuildReaders({ workspaceId: "ws-gh", integrations: [], github, goalIntents: [] });
    expect((reader as any).sourceName).toBe("github");
    return reader;
  };

  beforeEach(() => {
    listWorkspaceOpenIssuesMock.mockReset().mockResolvedValue({ items: [item("o1", false)], capped: false });
    listWorkspaceClosedItemsMock.mockReset().mockResolvedValue({ items: [item("c1", true)], complete: true });
  });

  it("reads open issues and the items closed in the detector window, for this installation", async () => {
    const before = Date.now();
    const read = await githubReader()();

    expect(read).toEqual({ source: "github", read: "ok", issues: [item("o1", false), item("c1", true)], closedItemsRead: true });
    const account = { accountLogin: "acme", accountType: "Organization" };
    expect(listWorkspaceOpenIssuesMock).toHaveBeenCalledWith("42", account);
    const [installationId, closedOpts] = listWorkspaceClosedItemsMock.mock.calls[0];
    expect(installationId).toBe("42");
    expect(closedOpts).toMatchObject(account);
    // 14 days back: the window staleHighActivity claims over.
    expect(before - closedOpts.since.getTime()).toBeGreaterThanOrEqual(14 * 86_400_000 - 5_000);
    expect(before - closedOpts.since.getTime()).toBeLessThanOrEqual(14 * 86_400_000);
  });

  it.each([
    ["fails", () => listWorkspaceClosedItemsMock.mockRejectedValue(new Error("rate limited")), [item("o1", false)]],
    ["hits its cap", () => listWorkspaceClosedItemsMock.mockResolvedValue({ items: [item("c1", true)], complete: false }), [item("o1", false), item("c1", true)]],
  ])("closed read %s: the open issues still come back, marked closedItemsRead false", async (_why, arrange, issues) => {
    arrange();
    expect(await githubReader()()).toEqual({ source: "github", read: "ok", issues, closedItemsRead: false });
  });

  it("open read fails: the reader throws, so runSourceReads marks github failed", async () => {
    listWorkspaceOpenIssuesMock.mockRejectedValue(new Error("boom"));
    const bundle = await realRunSourceReads([githubReader()], { now: new Date() });
    expect(bundle.sources.github).toEqual({ source: "github", read: "failed" });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// collectAgenticReads — pure helper unit suite (Task 3)
// ─────────────────────────────────────────────────────────────────────────────
describe("collectAgenticReads", () => {
  it("maps origin:'agentic' metrics to AgenticRead[], skipping deterministic ones", () => {
    const okSources = [
      { source: "amplitude", read: "ok", metrics: [{ key: "wau", value: 4321, unit: "count", origin: "agentic", priority: 50 }] },
      { source: "linear", read: "ok", metrics: [{ key: "cycle_time", value: 3, unit: "count", origin: "deterministic", priority: 10 }] },
    ];
    expect(collectAgenticReads(okSources as any)).toEqual([
      { tool: "amplitude", metricKey: "wau", label: "Weekly active users", value: 4321, unit: "count" },
    ]);
  });
  it("returns [] when there are no agentic metrics", () => {
    expect(collectAgenticReads([{ source: "linear", read: "ok", metrics: [] }] as any)).toEqual([]);
  });
});
