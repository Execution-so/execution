/**
 * F3 bill fence (spec 4.1, acceptance criteria 1 and 2): the background ledger,
 * the nightly cap and the meter, against the real DB. Only worstCaseWeighted
 * is pure; everything else asserts real SQL.
 */
// Pin a +03 zone so a local-time "start of day" is visibly wrong (memory
// tz-pinned-tests-need-a-control-assertion); the control assertion below
// proves the pin took.
process.env.TZ = "Asia/Riyadh";
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));
vi.mock("../strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { aiRequestLogs, paceTaskTraces, workspaceAiUsage, workspaces } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { seedPaceSystemUser, PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { getTierConfig } from "./tier-config";
import { consumeTokens } from "./token-tracker";
import {
  worstCaseWeighted,
  getBackgroundLedger,
  nightlyCapFor,
  reserveForTask,
  consumeBackgroundTokens,
  appendTraceStep,
  finishTask,
} from "./background-budget";

let fx: TwoWorkspaceFixture;
let A: string;
let B: string;

beforeAll(async () => {
  await seedPaceSystemUser();
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  B = fx.b.workspaceId;
});

afterEach(async () => {
  const ids = [A, B];
  await db.delete(aiRequestLogs).where(inArray(aiRequestLogs.workspaceId, ids));
  await db.delete(paceTaskTraces).where(inArray(paceTaskTraces.workspaceId, ids));
  await db.delete(workspaceAiUsage).where(inArray(workspaceAiUsage.workspaceId, ids));
  await db
    .update(workspaces)
    .set({
      nightlyBackgroundCap: null,
      modelApiKeyEncrypted: null,
      monthlyTokensUsed: 0,
      monthlyOverageTokens: 0,
      subscriptionTier: "pro_plus",
      plan: "pro_plus",
      trialEndsAt: null,
      trialConverted: false,
    })
    .where(inArray(workspaces.id, ids));
});

afterAll(async () => {
  await fx.cleanup();
});

async function logRow(workspaceId: string, weighted: number, bucket: "chat" | "background", createdAt?: Date) {
  await db.insert(aiRequestLogs).values({
    workspaceId,
    userId: PACE_SYSTEM_USER_ID,
    model: "interface",
    requestType: "test",
    promptTokens: weighted,
    completionTokens: 0,
    totalTokens: weighted,
    weightedTokens: weighted,
    budgetBucket: bucket,
    ...(createdAt ? { createdAt } : {}),
  });
}

async function readWorkspace(id: string) {
  const [w] = await db
    .select({ used: workspaces.monthlyTokensUsed, overage: workspaces.monthlyOverageTokens })
    .from(workspaces)
    .where(eq(workspaces.id, id));
  return w;
}

describe("worstCaseWeighted (eng review D8)", () => {
  // protects=the pre-call worst case that keeps the cap from being exceeded;
  // fails_when=the chars-per-token ratio, the max_tokens term, the engine x5 weight or the rounding up changes;
  // no_claim=nothing about real tokenizer counts.
  it("is ceil((chars / 3.5 + maxTokens) x weight)", () => {
    expect(worstCaseWeighted({ promptChars: 7_000, maxTokens: 4096, role: "interface" })).toBe(6096);
    expect(worstCaseWeighted({ promptChars: 7_000, maxTokens: 4096, role: "engine" })).toBe(30_480);
    expect(worstCaseWeighted({ promptChars: 1, maxTokens: 0, role: "interface" })).toBe(1);
  });
});

describe("getBackgroundLedger", () => {
  // protects=the ledger is today's (UTC) background spend of one workspace only;
  // fails_when=chat rows, yesterday's rows, another workspace's rows count, or the day starts at local midnight;
  // no_claim=nothing about the index being used.
  it("sums only today's UTC background rows of one workspace", async () => {
    // Control: the TZ pin took (01:30 UTC is 04:30 in Riyadh).
    expect(new Date("2026-03-10T01:30:00Z").getHours()).toBe(4);
    const now = new Date("2026-03-10T01:30:00Z");
    await logRow(A, 100, "background", new Date("2026-03-10T00:30:00Z"));
    await logRow(A, 50, "background", new Date("2026-03-10T01:00:00Z"));
    await logRow(A, 1000, "chat", new Date("2026-03-10T00:45:00Z"));
    // Yesterday in UTC but "today" in local Riyadh time.
    await logRow(A, 7, "background", new Date("2026-03-09T23:00:00Z"));
    await logRow(B, 3000, "background", new Date("2026-03-10T00:30:00Z"));

    expect(await getBackgroundLedger(A, now)).toBe(150);
    expect(await getBackgroundLedger(B, now)).toBe(3000);
  });

  // protects=SUM over no rows reads as 0, not null or a string;
  // fails_when=the coalesce or the Number() wrap is dropped;
  // no_claim=nothing else.
  it("is 0 with no rows", async () => {
    expect(await getBackgroundLedger(A, new Date())).toBe(0);
  });
});

describe("nightlyCapFor", () => {
  // protects=the per-workspace override beats the tier cap, and null falls back to the tier;
  // fails_when=the override is ignored, or the tier lookup reads the wrong column;
  // no_claim=nothing about who may set the override (Task 1.4 route).
  it("uses the override when set, else the tier cap", async () => {
    expect(await nightlyCapFor(A)).toBe(getTierConfig("pro_plus").nightlyBackgroundTokenCap);
    await db
      .update(workspaces)
      .set({ subscriptionTier: "pro", plan: "pro" })
      .where(eq(workspaces.id, A));
    expect(await nightlyCapFor(A)).toBe(getTierConfig("pro").nightlyBackgroundTokenCap);
    await db.update(workspaces).set({ nightlyBackgroundCap: 5_000 }).where(eq(workspaces.id, A));
    expect(await nightlyCapFor(A)).toBe(5_000);
  });

  // protects=a locked workspace gets no background AI (decision 0016);
  // fails_when=nightlyCapFor ignores the lock, so reserveForTask grants tokens.
  it("is 0 for a locked workspace, override or not", async () => {
    await db
      .update(workspaces)
      .set({ nightlyBackgroundCap: 5_000, trialEndsAt: new Date(Date.now() - 86_400_000), trialConverted: false })
      .where(eq(workspaces.id, A));
    expect(await nightlyCapFor(A)).toBe(0);
  });
});

describe("reserveForTask (criterion 2)", () => {
  // protects=a reservation is the smaller of the task cap and what is left under the nightly cap;
  // fails_when=the ledger is not subtracted or the task cap is not applied;
  // no_claim=nothing about how callers spend the allowance (Task 1.3).
  it("allows min(taskCap, cap - ledger) and writes a running trace", async () => {
    await db.update(workspaces).set({ nightlyBackgroundCap: 1_000 }).where(eq(workspaces.id, A));
    await logRow(A, 400, "background");
    const now = new Date();

    const r = await reserveForTask({ workspaceId: A, kind: "nightly_narrative", taskCap: 60_000, now });
    expect(r.allowed).toBe(600);
    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, r.traceId));
    expect(t.status).toBe("running");
    expect(t.tokenCap).toBe(600);
    expect(t.workspaceId).toBe(A);

    const r2 = await reserveForTask({ workspaceId: A, kind: "nightly_narrative", taskCap: 100, now });
    expect(r2.allowed).toBe(100);
  });

  // protects=criterion 2: at or over the cap the task is written skipped with skip_reason 'cap' and allowed 0;
  // fails_when=a capped task is left running, gets a non-zero allowance, or has no finished_at;
  // no_claim=nothing about zero model calls (the caller checks allowed; Task 1.3).
  it("writes a skipped trace with skip_reason 'cap' at the cap", async () => {
    await db.update(workspaces).set({ nightlyBackgroundCap: 1_000 }).where(eq(workspaces.id, A));
    await logRow(A, 1_000, "background");
    const now = new Date();

    const r = await reserveForTask({ workspaceId: A, kind: "nightly_cycle", taskCap: 60_000, now });
    expect(r.allowed).toBe(0);
    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, r.traceId));
    expect(t.status).toBe("skipped");
    expect(t.skipReason).toBe("cap");
    expect(t.tokenCap).toBe(0);
    expect(t.finishedAt?.getTime()).toBe(now.getTime());
  });

  // protects=decision 3: observe mode (own key) keeps the cap as a safety cap;
  // fails_when=a stored model key bypasses the cap the way it bypasses chat enforcement;
  // no_claim=nothing about deploymentMode policies without a stored key.
  it("skips at the cap for a workspace with its own model key too", async () => {
    await db
      .update(workspaces)
      .set({ nightlyBackgroundCap: 500, modelApiKeyEncrypted: "iv:tag:ciphertext" })
      .where(eq(workspaces.id, A));
    await logRow(A, 900, "background");

    const r = await reserveForTask({ workspaceId: A, kind: "nightly_narrative", taskCap: 60_000, now: new Date() });
    expect(r.allowed).toBe(0);
    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, r.traceId));
    expect(t.status).toBe("skipped");
    expect(t.skipReason).toBe("cap");
  });
});

describe("consumeBackgroundTokens (criterion 1)", () => {
  // protects=criterion 1: background spend is logged once as pace-system in the background bucket, tied to its trace,
  //   and never touches the chat budget (monthly_tokens_used, monthly_overage_tokens, workspace_ai_usage);
  // fails_when=it routes through consumeTokens, the P1 skip is removed, the bucket/user/parent_task_id is wrong,
  //   or the trace total diverges from the log row;
  // no_claim=nothing about the narrative wiring (Task 1.3).
  it("logs one background row, adds it to the trace, and leaves the monthly budget untouched", async () => {
    await db
      .update(workspaces)
      .set({ monthlyTokensUsed: 1234, monthlyOverageTokens: 56 })
      .where(eq(workspaces.id, A));
    const before = await readWorkspace(A);
    const { traceId } = await reserveForTask({ workspaceId: A, kind: "nightly_narrative", taskCap: 60_000, now: new Date() });

    const w = await consumeBackgroundTokens({
      traceId,
      workspaceId: A,
      role: "engine",
      promptTokens: 100,
      completionTokens: 50,
      requestType: "nightly_narrative",
    });
    expect(w).toBe(750);

    expect(await readWorkspace(A)).toEqual(before);
    const usage = await db.select().from(workspaceAiUsage).where(eq(workspaceAiUsage.workspaceId, A));
    expect(usage).toHaveLength(0);

    const rows = await db.select().from(aiRequestLogs).where(eq(aiRequestLogs.workspaceId, A));
    expect(rows).toHaveLength(1);
    expect(rows[0].budgetBucket).toBe("background");
    expect(rows[0].userId).toBe("pace-system");
    expect(rows[0].parentTaskId).toBe(traceId);
    expect(rows[0].weightedTokens).toBe(750);

    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, traceId));
    expect(t.weightedTokens).toBe(rows[0].weightedTokens);
  });

  // protects=the trace UPDATE is scoped to the workspace that owns the trace;
  // fails_when=the workspace filter is dropped and another workspace's call adds to this trace;
  // no_claim=nothing about the log row (it is written for the caller's workspace either way).
  it("does not add to a trace of another workspace", async () => {
    const { traceId } = await reserveForTask({ workspaceId: A, kind: "nightly_narrative", taskCap: 60_000, now: new Date() });
    await consumeBackgroundTokens({
      traceId,
      workspaceId: B,
      role: "interface",
      promptTokens: 10,
      completionTokens: 0,
      requestType: "nightly_narrative",
    });
    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, traceId));
    expect(t.weightedTokens).toBe(0);
  });
});

describe("appendTraceStep and finishTask", () => {
  // protects=steps append in order with an ISO 'at', and finishing sets status, reason and finished_at;
  // fails_when=the jsonb append overwrites earlier steps, 'at' is missing, or finished_at is not set;
  // no_claim=nothing about which steps callers record.
  it("appends steps and finishes the task", async () => {
    const { traceId } = await reserveForTask({ workspaceId: A, kind: "nightly_cycle", taskCap: 1_000, now: new Date() });
    await appendTraceStep(traceId, A, { step: "distill", kind: "model_call", detail: { n: 1 } });
    await appendTraceStep(traceId, A, { step: "investigate", kind: "skip", detail: "cap" });
    await finishTask(traceId, A, "skipped", "no_input");

    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, traceId));
    const steps = t.steps as Array<Record<string, unknown>>;
    expect(steps.map((s) => s.step)).toEqual(["distill", "investigate"]);
    expect(steps[0].detail).toEqual({ n: 1 });
    expect(typeof steps[0].at).toBe("string");
    expect(Number.isNaN(Date.parse(steps[0].at as string))).toBe(false);
    expect(t.status).toBe("skipped");
    expect(t.skipReason).toBe("no_input");
    expect(t.finishedAt).toBeInstanceOf(Date);
  });

  // protects=CLAUDE.md workspace scoping: a trace id paired with another workspace changes nothing;
  // fails_when=either helper filters by trace id alone;
  // no_claim=nothing about callers, which always pass the trace's own workspace.
  it("leaves a trace of another workspace untouched", async () => {
    const { traceId } = await reserveForTask({ workspaceId: A, kind: "nightly_cycle", taskCap: 1_000, now: new Date() });
    await appendTraceStep(traceId, B, { step: "distill", kind: "model_call" });
    await finishTask(traceId, B, "failed");

    const [t] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, traceId));
    expect(t.steps).toEqual([]);
    expect(t.status).toBe("running");
    expect(t.finishedAt).toBeNull();
  });
});

describe("chat consumeTokens on the real DB (eng review D11)", () => {
  // protects=D11: a chat charge still raises monthly_tokens_used and the month's workspace_ai_usage row by the weighted amount,
  //   and its log row is in the chat bucket;
  // fails_when=the background skip leaks into chat (no workspace_ai_usage row), the monthly increment is lost, or the default bucket changes;
  // no_claim=nothing about overage or notifications (the budget here is far from the threshold).
  it("charges the chat budget exactly as before", async () => {
    await db
      .update(workspaces)
      .set({ monthlyTokenBudget: 1_000_000 })
      .where(eq(workspaces.id, A));
    const before = await readWorkspace(A);

    const { weightedTokens } = await consumeTokens({
      workspaceId: A,
      userId: fx.userId,
      model: "engine",
      requestType: "chat",
      promptTokens: 20,
      completionTokens: 10,
    });
    expect(weightedTokens).toBe(150);

    const after = await readWorkspace(A);
    expect(after.used).toBe((before.used ?? 0) + 150);
    expect(after.overage).toBe(before.overage);

    // Fresh workspace: exactly one stats row, the current month's.
    const usage = await db.select().from(workspaceAiUsage).where(eq(workspaceAiUsage.workspaceId, A));
    expect(usage).toHaveLength(1);
    expect(usage[0].totalWeightedTokens).toBe(150);
    expect(usage[0].sonnetTokensUsed).toBe(30);

    const rows = await db.select().from(aiRequestLogs).where(eq(aiRequestLogs.workspaceId, A));
    expect(rows).toHaveLength(1);
    expect(rows[0].budgetBucket).toBe("chat");
    expect(rows[0].parentTaskId).toBeNull();
  });
});
