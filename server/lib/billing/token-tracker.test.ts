import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Module mocks ──────────────────────────────────────────────────────────────
vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(() => "fake"),
  getInvitationExpiry: vi.fn(() => new Date()),
}));

// Mock trackAIUsage from storage so we can spy on what consumeTokens passes it.
// (storage.ts uses ./db alias → empty stub, which breaks db.insert calls in tests.)
const trackAIUsageSpy = vi.fn(async () => {});
vi.mock("../../storage", () => ({
  trackAIUsage: (args: unknown) => trackAIUsageSpy(args),
  getWorkspaceAIUsage: vi.fn(async () => null),
}));

// Mock db for consumeTokens' workspace update queries
const updateSetWhereSpy = vi.fn(() => ({
  returning: vi.fn(() =>
    Promise.resolve([
      {
        monthlyTokensUsed: 100,
        monthlyTokenBudget: 50000,
        subscriptionTier: "free",
      },
    ])
  ),
}));

// Row returned by checkTokenBudget's single-row SELECT. null => workspace not found.
let workspaceRow: Record<string, unknown> | null = null;

vi.mock("../../db", () => ({
  db: {
    insert: vi.fn(() => ({
      values: vi.fn(async () => {}),
    })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(() => Promise.resolve(workspaceRow ? [workspaceRow] : [])),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: updateSetWhereSpy,
      })),
    })),
  },
}));

// Import after mocks
import { trackSubAgentUsage, consumeTokens, checkTokenBudget } from "./token-tracker";

// ─────────────────────────────────────────────────────────────────────────────

describe("trackSubAgentUsage (codex F5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trackAIUsageSpy.mockImplementation(async () => {});
    updateSetWhereSpy.mockImplementation(() => ({
      returning: vi.fn(() =>
        Promise.resolve([
          {
            monthlyTokensUsed: 100,
            monthlyTokenBudget: 50000,
            subscriptionTier: "free",
          },
        ])
      ),
    }));
  });

  // Test 1: rejects when parentMessageId is missing
  it("rejects when parentMessageId is missing", async () => {
    await expect(
      // @ts-expect-error missing parentMessageId intentionally
      trackSubAgentUsage({
        workspaceId: "ws-1",
        userId: "u-1",
        model: "interface",
        requestType: "verifier",
        promptTokens: 100,
        completionTokens: 50,
      }),
    ).rejects.toThrow(/parentMessageId/);
  });

  // Test 2: passes parentMessageId through consumeTokens -> trackAIUsage
  it("passes parentMessageId through to consumeTokens -> trackAIUsage", async () => {
    await trackSubAgentUsage({
      workspaceId: "ws-1",
      userId: "u-1",
      model: "interface",
      requestType: "verifier",
      promptTokens: 100,
      completionTokens: 50,
      parentMessageId: "msg-42",
    });

    // trackAIUsage should have been called with parentMessageId
    expect(trackAIUsageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ parentMessageId: "msg-42" }),
    );
  });

  // Test 3: charges workspace.usedTokens via consumeTokens (workspace update runs)
  it("charges workspace.usedTokens via consumeTokens (workspace update runs)", async () => {
    const returningSpy = vi.fn(() =>
      Promise.resolve([
        {
          monthlyTokensUsed: 200,
          monthlyTokenBudget: 50000,
          subscriptionTier: "free",
        },
      ])
    );
    updateSetWhereSpy.mockImplementation(() => ({
      returning: returningSpy,
    }));

    await trackSubAgentUsage({
      workspaceId: "ws-budget",
      userId: "u-1",
      model: "interface",
      requestType: "verifier",
      promptTokens: 100,
      completionTokens: 50,
      parentMessageId: "msg-budget-test",
    });

    // consumeTokens always calls db.update(workspaces).set().where().returning()
    expect(updateSetWhereSpy).toHaveBeenCalled();
  });
});

describe("consumeTokens (Pivot T5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trackAIUsageSpy.mockImplementation(async () => {});
    updateSetWhereSpy.mockImplementation(() => ({
      returning: vi.fn(() =>
        Promise.resolve([
          {
            monthlyTokensUsed: 100,
            monthlyTokenBudget: 50000,
            subscriptionTier: "free",
          },
        ])
      ),
    }));
  });

  it("weights engine 5x, interface 1x, and forwards modelId", async () => {
    const result = await consumeTokens({
      workspaceId: "ws-1", userId: "u-1",
      model: "engine", modelId: "claude-sonnet-4-6",
      requestType: "chat", promptTokens: 100, completionTokens: 100,
    });
    expect(result.weightedTokens).toBe(1000);
    expect(trackAIUsageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "claude-sonnet-4-6" }),
    );

    const r2 = await consumeTokens({
      workspaceId: "ws-1", userId: "u-1",
      model: "interface", requestType: "chat", promptTokens: 100, completionTokens: 100,
    });
    expect(r2.weightedTokens).toBe(200);
  });
});

describe("checkTokenBudget meterMode (Pivot T6, eng-review 6A)", () => {
  // Exhausted: used(50k) + overage(60k) = 110k >= budget(50k) + cap(50k * 1.0) = 100k
  const exhausted = {
    subscriptionTier: "pro",
    monthlyTokenBudget: 50_000,
    monthlyTokensUsed: 50_000,
    monthlyOverageTokens: 60_000,
    overageCapMultiplier: 1.0,
    trialEndsAt: null,
    trialConverted: false,
    modelPolicy: null as unknown,
    modelApiKeyEncrypted: null as string | null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    workspaceRow = null;
  });

  it("meterMode=observe for a byok workspace: allowed stays true at exhaustion", async () => {
    workspaceRow = { ...exhausted, modelPolicy: { deploymentMode: "byok" } };
    const result = await checkTokenBudget("ws-byok-exhausted");
    expect(result.meterMode).toBe("observe");
    expect(result.allowed).toBe(true); // records, never blocks
  });

  it("meterMode=observe when a workspace key is stored, whatever the mode says", async () => {
    workspaceRow = { ...exhausted, modelApiKeyEncrypted: "iv:tag:ciphertext" };
    const result = await checkTokenBudget("ws-ownkey-exhausted");
    expect(result.meterMode).toBe("observe");
    expect(result.allowed).toBe(true);
  });

  // protects=a locked workspace spends no AI on any meter mode (decision 0016);
  // fails_when=the lock is ignored in observe mode or for a fresh budget.
  it("a locked workspace is denied even with budget left and its own key", async () => {
    workspaceRow = {
      ...exhausted,
      monthlyTokensUsed: 0,
      monthlyOverageTokens: 0,
      trialEndsAt: new Date(Date.now() - 86_400_000),
      trialConverted: false,
      modelApiKeyEncrypted: "iv:tag:ciphertext",
    };
    const result = await checkTokenBudget("ws-locked");
    expect(result.locked).toBe(true);
    expect(result.allowed).toBe(false);
  });

  it("meterMode=enforce for plain saas workspaces (existing behavior intact)", async () => {
    workspaceRow = { ...exhausted };
    const result = await checkTokenBudget("ws-saas-exhausted");
    expect(result.meterMode).toBe("enforce");
    expect(result.allowed).toBe(false);
  });

  // protects=a self-hoster pays their own AI bill, so no budget of ours can stop them;
  // fails_when=the self-host check is dropped from meterMode.
  it("meterMode=observe on a self-hosted install: allowed stays true at exhaustion", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    workspaceRow = { ...exhausted };
    const result = await checkTokenBudget("ws-self-host-exhausted");
    vi.unstubAllEnvs();
    expect(result.meterMode).toBe("observe");
    expect(result.allowed).toBe(true);
  });

  it("an UNREADABLE stored policy falls back to enforce here (the factory is the fail-closed layer)", async () => {
    workspaceRow = { ...exhausted, modelPolicy: { provider: { kind: "gemini" } } };
    const result = await checkTokenBudget("ws-bad-policy");
    expect(result.meterMode).toBe("enforce");
    expect(result.allowed).toBe(false);
  });

  it("a missing workspace still enforces", async () => {
    workspaceRow = null;
    const result = await checkTokenBudget("ws-nope");
    expect(result.meterMode).toBe("enforce");
    expect(result.allowed).toBe(false);
  });
});

describe("consumeTokens stays a chat charge (F3, eng review D11)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workspaceRow = null;
    trackAIUsageSpy.mockImplementation(async () => {});
    updateSetWhereSpy.mockImplementation(() => ({
      returning: vi.fn(() =>
        Promise.resolve([
          { monthlyTokensUsed: 100, monthlyTokenBudget: 50000, subscriptionTier: "free" },
        ])
      ),
    }));
  });

  // protects=D11: consumeTokens logs in the chat bucket and increments monthly_tokens_used by the weighted amount;
  // fails_when=consumeTokens starts passing budgetBucket 'background' (or any bucket other than chat), or stops incrementing the monthly counter;
  // no_claim=nothing about the SQL itself (the real-DB case in background-budget.test.ts covers that).
  it("forwards no background bucket to trackAIUsage and increments monthlyTokensUsed", async () => {
    const { db } = await import("../../db");
    await consumeTokens({
      workspaceId: "ws-1", userId: "u-1",
      model: "engine", requestType: "chat", promptTokens: 10, completionTokens: 10,
    });

    const args = (trackAIUsageSpy.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(args.budgetBucket ?? "chat").toBe("chat");
    expect(args.parentTaskId).toBeUndefined();

    const updateMock = db.update as unknown as { mock: { results: Array<{ value: { set: { mock: { calls: unknown[][] } } } }> } };
    const setArg = updateMock.mock.results[0].value.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg).toHaveProperty("monthlyTokensUsed");
  });
});
