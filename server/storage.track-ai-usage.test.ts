import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../auth", () => ({
  generateInvitationToken: vi.fn(() => "fake"),
  getInvitationExpiry: vi.fn(() => new Date()),
}));

// Flexible mock that can be configured per-test
const valuesSpy = vi.fn();

vi.mock("./db", () => ({
  db: {
    insert: vi.fn(() => ({
      values: valuesSpy,
    })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(() => Promise.resolve([])),
        })),
      })),
    })),
  },
}));

import { trackAIUsage } from "./storage";

// ── Existing test (codex X12) ─────────────────────────────────────────────────
describe("trackAIUsage defensive fallback (codex X12)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    valuesSpy.mockImplementation(() => Promise.resolve());
  });

  it("falls back to insert without totalDurationMs when column is missing", async () => {
    let attempt = 0;
    valuesSpy.mockImplementation((row: any) => {
      attempt += 1;
      if (attempt === 1 && row.totalDurationMs !== undefined) {
        return Promise.reject(
          new Error(
            'column "total_duration_ms" of relation "ai_request_logs" does not exist',
          ),
        );
      }
      return Promise.resolve();
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "interface",
      requestType: "test",
      promptTokens: 10,
      completionTokens: 5,
      totalDurationMs: 12345,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/total_duration_ms.*missing/),
      expect.any(Error),
    );
    warn.mockRestore();
  });
});

// ── New tests (codex F5 / T7) ─────────────────────────────────────────────────
describe("trackAIUsage parentMessageId (codex F5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    valuesSpy.mockImplementation(() => Promise.resolve());
  });

  // Test 4: trackAIUsage accepts optional parentMessageId and passes it to db.insert values
  it("accepts optional parentMessageId and passes it to db.insert().values() payload", async () => {
    // trackAIUsage calls db.insert().values() twice:
    //   1st call: aiRequestLogs insert (contains parentMessageId)
    //   2nd call: workspaceAiUsage upsert (no parentMessageId)
    // Capture only the first call.
    const capturedCalls: Array<Record<string, unknown>> = [];
    valuesSpy.mockImplementation((row: Record<string, unknown>) => {
      capturedCalls.push(row);
      return Promise.resolve();
    });

    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "interface",
      requestType: "test-direct",
      promptTokens: 50,
      completionTokens: 25,
      parentMessageId: "msg-direct-99",
    });

    expect(capturedCalls.length).toBeGreaterThanOrEqual(1);
    // First call is the aiRequestLogs insert
    expect(capturedCalls[0].parentMessageId).toBe("msg-direct-99");
  });

  // Test 5: trackAIUsage defensive fallback — retries without parent_message_id on column-missing error
  it("defensive fallback: retries without parentMessageId when column is missing", async () => {
    let callCount = 0;
    let secondCallValues: Record<string, unknown> | undefined;

    valuesSpy.mockImplementation((row: Record<string, unknown>) => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.reject(
          new Error(
            'column "parent_message_id" of relation "ai_request_logs" does not exist',
          ),
        );
      }
      secondCallValues = row;
      return Promise.resolve();
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "interface",
      requestType: "test",
      promptTokens: 10,
      completionTokens: 5,
      parentMessageId: "msg-fallback",
    });

    // Should have warned about missing column
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/parent_message_id.*missing/),
      expect.any(Error),
    );

    // Second call should not include parentMessageId
    expect(secondCallValues).toBeDefined();
    expect(secondCallValues!.parentMessageId).toBeUndefined();

    warn.mockRestore();
  });
});

// ── Pivot T5: role-based weighting + modelId ──────────────────────────────────
describe("trackAIUsage weighting (Pivot T5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    valuesSpy.mockImplementation(() => Promise.resolve());
  });

  it("weights an engine call 5x, records modelId, and buckets into sonnetTokensUsed", async () => {
    // trackAIUsage calls db.insert().values() twice:
    //   1st call: aiRequestLogs insert (weightedTokens, modelId)
    //   2nd call: workspaceAiUsage upsert (haikuTokensUsed/sonnetTokensUsed split)
    const capturedCalls: Array<Record<string, unknown>> = [];
    valuesSpy.mockImplementation((row: Record<string, unknown>) => {
      capturedCalls.push(row);
      return Promise.resolve();
    });

    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "engine",
      modelId: "claude-sonnet-4-6",
      requestType: "test-weighting",
      promptTokens: 100,
      completionTokens: 50,
    });

    // 150 raw tokens x5 (engine) = 750 weighted.
    expect(capturedCalls[0].weightedTokens).toBe(750);
    expect(capturedCalls[0].modelId).toBe("claude-sonnet-4-6");
    // Role bucketing: engine goes into sonnetTokensUsed (legacy column name),
    // never haikuTokensUsed.
    expect(capturedCalls[1].sonnetTokensUsed).toBe(150);
    expect(capturedCalls[1].haikuTokensUsed).toBe(0);
  });
});

// ── F3 bill fence: budget bucket (eng review D11 regression contract) ─────────
describe("trackAIUsage budget bucket (F3, D11)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    valuesSpy.mockImplementation(() => Promise.resolve());
  });

  // protects=D11: a call without budgetBucket is a chat call, logged as 'chat' and still upserting workspace_ai_usage;
  // fails_when=the default bucket changes, the field is dropped from the insert, or chat calls skip the monthly upsert;
  // no_claim=nothing about the real column default (the DB default is also 'chat'; this pins the payload).
  it("writes budgetBucket 'chat' and parentTaskId null by default, and still upserts monthly usage", async () => {
    const capturedCalls: Array<Record<string, unknown>> = [];
    valuesSpy.mockImplementation((row: Record<string, unknown>) => {
      capturedCalls.push(row);
      return Promise.resolve();
    });
    const { db } = await import("./db");

    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "interface",
      requestType: "chat",
      promptTokens: 10,
      completionTokens: 5,
    });

    expect(capturedCalls[0].budgetBucket).toBe("chat");
    expect(capturedCalls[0].parentTaskId).toBeNull();
    // Second values() call is the workspace_ai_usage insert (select returned no row).
    expect(db.select).toHaveBeenCalled();
    expect(capturedCalls).toHaveLength(2);
    expect(capturedCalls[1].totalWeightedTokens).toBe(15);
  });

  // protects=P2: a deploy-before-boot race (budget_bucket or parent_task_id missing) still logs the request;
  // fails_when=the retry branch is missing (the error propagates and the call is lost) or the retry still sends a new field;
  // no_claim=nothing about the three older retry branches.
  it("retries without budgetBucket and parentTaskId when either column is missing", async () => {
    const capturedCalls: Array<Record<string, unknown>> = [];
    valuesSpy.mockImplementation((row: Record<string, unknown>) => {
      capturedCalls.push(row);
      if (capturedCalls.length === 1) {
        return Promise.reject(
          new Error('column "budget_bucket" of relation "ai_request_logs" does not exist'),
        );
      }
      return Promise.resolve();
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "interface",
      requestType: "nightly_narrative",
      promptTokens: 10,
      completionTokens: 5,
      budgetBucket: "background",
      parentTaskId: "trace-1",
    });

    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/budget_bucket.*missing/),
      expect.any(Error),
    );
    const retry = capturedCalls[1];
    expect(retry).toBeDefined();
    expect("budgetBucket" in retry).toBe(false);
    expect("parentTaskId" in retry).toBe(false);
    expect(retry.weightedTokens).toBe(15);
    warn.mockRestore();
  });

  // protects=P1: a background call never touches workspace_ai_usage (the monthly usage display);
  // fails_when=the background skip is removed and the monthly stats row is read or written;
  // no_claim=nothing about workspaces.monthly_tokens_used (trackAIUsage never touches it; see background-budget.test.ts).
  it("skips the monthly usage upsert for a background call", async () => {
    const capturedCalls: Array<Record<string, unknown>> = [];
    valuesSpy.mockImplementation((row: Record<string, unknown>) => {
      capturedCalls.push(row);
      return Promise.resolve();
    });
    const { db } = await import("./db");

    await trackAIUsage({
      workspaceId: "ws-1",
      userId: "pace-system",
      model: "engine",
      requestType: "nightly_narrative",
      promptTokens: 10,
      completionTokens: 5,
      budgetBucket: "background",
      parentTaskId: "trace-1",
    });

    expect(capturedCalls).toHaveLength(1);
    expect(capturedCalls[0].budgetBucket).toBe("background");
    expect(capturedCalls[0].parentTaskId).toBe("trace-1");
    expect(db.select).not.toHaveBeenCalled();
  });
});
