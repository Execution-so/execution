import { describe, it, expect, vi, beforeEach } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { runStrategyGenerationV2 } from "./strategy-generation-runner";
import { STRATEGY_GENERATION_TOOL_NAME } from "./strategy-generation";

// Pre-canned valid tool input (mirrors strategy-generation.test.ts fixture)
const VALID_INPUT = {
  objectives: [
    {
      title: "Reach $5M ARR",
      description: "Grow revenue to $5M annual recurring",
      keyResults: [
        { title: "Hit $5M ARR by end of period", baseline: "1500000", target: "5000000", unit: "$" },
        { title: "Grow MRR by 12% MoM", baseline: "0", target: "12", unit: "%" },
      ],
    },
    {
      title: "Make retention a moat",
      description: "Churn is the silent killer at this stage",
      keyResults: [
        { title: "Reduce logo churn", baseline: "8", target: "4", unit: "%" },
      ],
    },
  ],
  focusArea: "Revenue Growth",
  insight: "Founder-led GTM caps at this stage; the wedge is a sales hire, then ICP focus.",
};

// A lone objective parses fine but trips the validator's `< 2 objectives`
// hard error — the only parse-pass-validate-fail case after initiative
// removal. Keeps the retry/fallback seam genuinely exercised.
const INVALID_INPUT_LONE_OBJECTIVE = {
  ...VALID_INPUT,
  objectives: [VALID_INPUT.objectives[0]],
};

function makeToolMessage(input: unknown): Anthropic.Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    stop_reason: "tool_use",
    stop_sequence: null,
    usage: {
      input_tokens: 800,
      output_tokens: 600,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
    content: [
      { type: "tool_use", id: "tu_1", name: STRATEGY_GENERATION_TOOL_NAME, input },
    ],
  };
}

function makeTextOnlyMessage(): Anthropic.Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
    content: [{ type: "text", text: "Sorry, can't generate this strategy." }],
  };
}

const planStart = new Date("2026-05-09T00:00:00Z");
const planEnd = new Date("2027-05-09T00:00:00Z");
const aiMessages = [{ role: "user" as const, content: "generate" }];

describe("runStrategyGenerationV2 — happy path", () => {
  it("returns the parsed + transformed output on first call", async () => {
    const create = vi.fn().mockResolvedValueOnce(makeToolMessage(VALID_INPUT));
    const client = { messages: { create } } as unknown as Anthropic;
    const onTokens = vi.fn();

    const result = await runStrategyGenerationV2(client, aiMessages, planStart, planEnd, onTokens);

    expect(create).toHaveBeenCalledTimes(1);
    expect(result.isFallback).toBe(false);
    expect(result.data.objectives[0].title).toBe("Reach $5M ARR");
    expect(result.data.initiatives).toEqual([]);
    expect(result.data.focusArea).toBe("Revenue Growth");
    expect(onTokens).toHaveBeenCalledWith(800, 600);
  });
});

describe("runStrategyGenerationV2 — retry paths", () => {
  it("retries when first response is text-only (parse failure), succeeds on second call", async () => {
    const create = vi.fn()
      .mockResolvedValueOnce(makeTextOnlyMessage())
      .mockResolvedValueOnce(makeToolMessage(VALID_INPUT));
    const client = { messages: { create } } as unknown as Anthropic;
    const onTokens = vi.fn();

    const result = await runStrategyGenerationV2(client, aiMessages, planStart, planEnd, onTokens);

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.isFallback).toBe(false);
    expect(result.data.objectives[0].title).toBe("Reach $5M ARR");
    expect(onTokens).toHaveBeenCalledTimes(2);
  });

  it("retries with retry-prompt when first response fails validation", async () => {
    const create = vi.fn()
      .mockResolvedValueOnce(makeToolMessage(INVALID_INPUT_LONE_OBJECTIVE))
      .mockResolvedValueOnce(makeToolMessage(VALID_INPUT));
    const client = { messages: { create } } as unknown as Anthropic;
    const onTokens = vi.fn();

    const result = await runStrategyGenerationV2(client, aiMessages, planStart, planEnd, onTokens);

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.isFallback).toBe(false);
    expect(result.data.objectives[0].title).toBe("Reach $5M ARR");

    // Second call's messages should include the retry prompt as a user message
    const secondCallArgs = create.mock.calls[1][0];
    const lastMsg = secondCallArgs.messages[secondCallArgs.messages.length - 1];
    expect(lastMsg.role).toBe("user");
    expect(lastMsg.content).toMatch(/validation errors/i);
    expect(lastMsg.content).toMatch(/only 1 objective, a lone objective is not a strategy; generate 2 objectives by default/i);
  });
});

describe("runStrategyGenerationV2 — fallback", () => {
  it("returns hardcoded fallback data with isFallback: true when both attempts fail", async () => {
    const create = vi.fn()
      .mockResolvedValueOnce(makeToolMessage(INVALID_INPUT_LONE_OBJECTIVE))
      .mockResolvedValueOnce(makeToolMessage(INVALID_INPUT_LONE_OBJECTIVE));
    const client = { messages: { create } } as unknown as Anthropic;
    const onTokens = vi.fn();

    const result = await runStrategyGenerationV2(client, aiMessages, planStart, planEnd, onTokens);

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.isFallback).toBe(true);
    expect(result.data.focusArea).toBe("Strategic Growth");  // canonical fallback marker
    expect(result.data.initiatives).toEqual([]); // fallback must not smuggle initiatives back in
    // Nobody measured the stock goals: no invented baselines (80, 30, 10, 4.0 once).
    const krs = result.data.objectives.flatMap((o) => o.keyResults);
    expect(krs.length).toBeGreaterThan(0);
    expect(krs.every((kr) => kr.baseline === undefined)).toBe(true);
    expect(onTokens).toHaveBeenCalledTimes(2);
  });
});
