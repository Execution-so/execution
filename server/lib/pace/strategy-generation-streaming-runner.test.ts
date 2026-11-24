import { describe, it, expect, vi, beforeEach } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { STRATEGY_GENERATION_TOOL_NAME } from "./strategy-generation";

vi.mock("./strategy-generation-runner", async () => {
  const actual = await vi.importActual<typeof import("./strategy-generation-runner")>(
    "./strategy-generation-runner",
  );
  return {
    ...actual,
    runStrategyGenerationV2: vi.fn(),
  };
});

import { runStrategyGenerationStreaming } from "./strategy-generation-streaming-runner";
import * as legacyRunner from "./strategy-generation-runner";
import { AI_MODELS } from "../ai-models";

const VALID_TOOL_INPUT = {
  objectives: [
    {
      title: "Reach $5M ARR",
      description: "Grow revenue",
      keyResults: [{ title: "ARR EOY", baseline: "1500000", target: "5000000", unit: "$" }],
    },
    {
      title: "Make retention a moat",
      description: "Churn is the silent killer",
      keyResults: [{ title: "Reduce logo churn", baseline: "8", target: "4", unit: "%" }],
    },
  ],
  focusArea: "Revenue Growth",
  insight: "Founder-led GTM caps at this stage.",
};

function makeFakeStream(opts: {
  thinkingDeltas: string[];
  toolInput?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  abortSignal?: AbortSignal;
  streamError?: Error;
  throwAfterEvents?: number;
}) {
  const events: any[] = [{ type: "message_start" }];
  for (const t of opts.thinkingDeltas) {
    events.push({
      type: "content_block_delta",
      delta: { type: "thinking_delta", thinking: t },
    });
  }
  if (opts.toolInput) {
    events.push({
      type: "content_block_delta",
      delta: { type: "input_json_delta", partial_json: JSON.stringify(opts.toolInput) },
    });
  }
  events.push({ type: "message_stop" });

  const finalMessage = {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: opts.inputTokens ?? 1000,
      output_tokens: opts.outputTokens ?? 800,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
    content: opts.toolInput
      ? [{ type: "tool_use", id: "tu_1", name: STRATEGY_GENERATION_TOOL_NAME, input: opts.toolInput }]
      : [{ type: "text", text: "" }],
  };

  const throwAfter = opts.throwAfterEvents ?? 1;

  return {
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        async next() {
          if (opts.abortSignal?.aborted) {
            const err: any = new Error("Aborted");
            err.name = "AbortError";
            throw err;
          }
          if (opts.streamError && i >= throwAfter) {
            throw opts.streamError;
          }
          if (i >= events.length) return { value: undefined, done: true };
          return { value: events[i++], done: false };
        },
      };
    },
    finalMessage: async () => finalMessage,
    abort: vi.fn(),
  };
}

function makeMockClient(stream: any): Anthropic {
  return {
    messages: {
      stream: vi.fn(() => stream),
      create: vi.fn(),
    },
  } as unknown as Anthropic;
}

describe("runStrategyGenerationStreaming", () => {
  const ctx = {
    aiMessages: [{ role: "user" as const, content: "Generate strategy" }],
    planStart: new Date("2026-05-10"),
    planEnd: new Date("2027-05-10"),
  };

  beforeEach(() => vi.clearAllMocks());

  it("happy path: streams thinking, parses tool_use, returns valid result", async () => {
    const stream = makeFakeStream({
      thinkingDeltas: [
        "Reading the user's stage and headcount carefully. ".padEnd(60),
        "\n\nNoticing they're series-A which means GTM is the wedge. ".padEnd(80),
      ],
      toolInput: VALID_TOOL_INPUT,
    });
    const client = makeMockClient(stream);
    const onThinking = vi.fn();
    const onDrafting = vi.fn();
    const onTokens = vi.fn();

    const result = await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: onThinking, drafting: onDrafting }, onTokens,
      new AbortController().signal,
    );

    expect(result.isFallback).toBe(false);
    expect(result.data.objectives[0].title).toBe("Reach $5M ARR");
    expect(result.data.initiatives).toEqual([]);
    expect(onThinking).toHaveBeenCalled();
    expect(onDrafting).not.toHaveBeenCalled();
    expect(onTokens).toHaveBeenCalledWith(1000, 800);
    expect(legacyRunner.runStrategyGenerationV2).not.toHaveBeenCalled();
  });

  it("validation failure: emits drafting and falls back to legacy runner", async () => {
    const invalidInput = {
      ...VALID_TOOL_INPUT,
      objectives: [VALID_TOOL_INPUT.objectives[0]], // lone objective → validator hard error
    };
    const stream = makeFakeStream({
      thinkingDeltas: ["Reading carefully. ".padEnd(40)],
      toolInput: invalidInput,
    });
    const client = makeMockClient(stream);
    const onDrafting = vi.fn();
    (legacyRunner.runStrategyGenerationV2 as any).mockResolvedValue({
      data: {
        objectives: VALID_TOOL_INPUT.objectives,
        initiatives: [],
        focusArea: "Revenue Growth",
        insight: "OK",
      },
      isFallback: false,
    });

    const result = await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: onDrafting }, vi.fn(),
      new AbortController().signal,
    );

    expect(onDrafting).toHaveBeenCalledOnce();
    expect(legacyRunner.runStrategyGenerationV2).toHaveBeenCalled();
    expect(result.isFallback).toBe(false);
  });

  it("both runs fail: returns isFallback=true via legacy runner result", async () => {
    const stream = makeFakeStream({
      thinkingDeltas: [],
      toolInput: undefined,
    });
    const client = makeMockClient(stream);
    (legacyRunner.runStrategyGenerationV2 as any).mockResolvedValue({
      data: {
        objectives: [], initiatives: [], focusArea: "Strategic Growth", insight: "fallback",
      },
      isFallback: true,
    });

    const result = await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
    );

    expect(result.isFallback).toBe(true);
  });

  it("filters self-references in thinking deltas before emitting", async () => {
    const stream = makeFakeStream({
      thinkingDeltas: ["As Claude, I'm reasoning about this carefully. ".padEnd(80)],
      toolInput: VALID_TOOL_INPUT,
    });
    const client = makeMockClient(stream);
    const onThinking = vi.fn();

    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: onThinking, drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
    );

    const allEmitted = onThinking.mock.calls.map((c) => c[0]).join("");
    expect(allEmitted).not.toContain("Claude");
    expect(allEmitted).toContain("—");
  });

  it("does not forward input_json_delta to thinking emitter", async () => {
    const stream = makeFakeStream({
      thinkingDeltas: [],
      toolInput: VALID_TOOL_INPUT,
    });
    const client = makeMockClient(stream);
    const onThinking = vi.fn();

    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: onThinking, drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
    );

    expect(onThinking).not.toHaveBeenCalled();
  });

  it("aborts cleanly when AbortSignal is fired mid-stream", async () => {
    const ac = new AbortController();
    const stream = makeFakeStream({
      thinkingDeltas: ["First. ".padEnd(40), "Second. ".padEnd(40)],
      toolInput: VALID_TOOL_INPUT,
      abortSignal: ac.signal,
    });
    const client = makeMockClient(stream);

    ac.abort();
    await expect(
      runStrategyGenerationStreaming(
        client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
        { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(), ac.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("invokes anthropic.messages.stream with thinking enabled, tool_choice auto, AND signal in second-arg options", async () => {
    const stream = makeFakeStream({
      thinkingDeltas: [],
      toolInput: VALID_TOOL_INPUT,
    });
    const client = makeMockClient(stream);
    const signal = new AbortController().signal;

    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(), signal,
    );

    const mockCall = (client.messages.stream as any).mock.calls[0];
    const [params, options] = mockCall;
    expect(params.thinking).toEqual({ type: "enabled", budget_tokens: 8192 });
    expect(params.tool_choice).toEqual({ type: "auto" });
    expect(params.tools).toBeDefined();
    expect(options).toBeDefined();
    expect(options.signal).toBe(signal);
  });

  it("uses PACE_GENERATION_THINKING_BUDGET env override when set, AND scales max_tokens accordingly", async () => {
    const original = process.env.PACE_GENERATION_THINKING_BUDGET;
    process.env.PACE_GENERATION_THINKING_BUDGET = "4096";
    try {
      const stream = makeFakeStream({ thinkingDeltas: [], toolInput: VALID_TOOL_INPUT });
      const client = makeMockClient(stream);
      await runStrategyGenerationStreaming(
        client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
        { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
        new AbortController().signal,
      );
      const callArgs = (client.messages.stream as any).mock.calls[0][0];
      expect(callArgs.thinking.budget_tokens).toBe(4096);
      expect(callArgs.max_tokens).toBe(4096 + 8192);
    } finally {
      process.env.PACE_GENERATION_THINKING_BUDGET = original;
    }
  });

  it("scales max_tokens with thinking budget at default (8192)", async () => {
    const stream = makeFakeStream({ thinkingDeltas: [], toolInput: VALID_TOOL_INPUT });
    const client = makeMockClient(stream);
    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
    );
    const callArgs = (client.messages.stream as any).mock.calls[0][0];
    expect(callArgs.max_tokens).toBe(8192 + 8192);
  });

  it("appends persona-reinforcement line to system prompt", async () => {
    const stream = makeFakeStream({ thinkingDeltas: [], toolInput: VALID_TOOL_INPUT });
    const client = makeMockClient(stream);
    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
    );
    const callArgs = (client.messages.stream as any).mock.calls[0][0];
    expect(callArgs.system).toContain("Reason in-character as Pace");
    expect(callArgs.system).toContain("Never refer to yourself");
  });

  it("recovery: stream throws mid-iteration → emits drafting → falls back to legacy runner", async () => {
    const networkError = new Error("APIError 500: server overloaded");
    const stream = makeFakeStream({
      thinkingDeltas: ["Got partway through thinking. ".padEnd(40)],
      toolInput: VALID_TOOL_INPUT,
      streamError: networkError,
      throwAfterEvents: 2,
    });
    const client = makeMockClient(stream);
    const onDrafting = vi.fn();
    (legacyRunner.runStrategyGenerationV2 as any).mockResolvedValue({
      data: {
        objectives: VALID_TOOL_INPUT.objectives,
        initiatives: [],
        focusArea: "Revenue Growth",
        insight: "Recovered from streaming failure.",
      },
      isFallback: false,
    });

    const result = await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: onDrafting }, vi.fn(),
      new AbortController().signal,
    );

    expect(onDrafting).toHaveBeenCalledOnce();
    expect(legacyRunner.runStrategyGenerationV2).toHaveBeenCalled();
    expect(result.isFallback).toBe(false);
    expect(result.data.insight).toContain("Recovered");
  });

  it("recovery: AbortError is re-thrown, NOT caught and recovered", async () => {
    const abortError: any = new Error("Aborted");
    abortError.name = "AbortError";
    const stream = makeFakeStream({
      thinkingDeltas: ["Started. ".padEnd(40)],
      toolInput: VALID_TOOL_INPUT,
      streamError: abortError,
      throwAfterEvents: 2,
    });
    const client = makeMockClient(stream);

    await expect(
      runStrategyGenerationStreaming(
        client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
        { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(legacyRunner.runStrategyGenerationV2).not.toHaveBeenCalled();
  });

  it("recovery: 401/403 non-transient errors are re-thrown, NOT recovered via legacy", async () => {
    const authError = Object.assign(new Error("Unauthorized"), { status: 401 });
    const stream = makeFakeStream({
      thinkingDeltas: ["Started. ".padEnd(40)],
      toolInput: VALID_TOOL_INPUT,
      streamError: authError,
      throwAfterEvents: 2,
    });
    const client = makeMockClient(stream);

    await expect(
      runStrategyGenerationStreaming(
        client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
        { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ status: 401 });

    expect(legacyRunner.runStrategyGenerationV2).not.toHaveBeenCalled();
  });

  it("recovery: 429 rate-limit IS recovered via legacy (transient)", async () => {
    const rateLimitError = Object.assign(new Error("Rate limited"), { status: 429 });
    const stream = makeFakeStream({
      thinkingDeltas: ["Started. ".padEnd(40)],
      toolInput: VALID_TOOL_INPUT,
      streamError: rateLimitError,
      throwAfterEvents: 2,
    });
    const client = makeMockClient(stream);
    const onDrafting = vi.fn();
    (legacyRunner.runStrategyGenerationV2 as any).mockResolvedValue({
      data: {
        objectives: VALID_TOOL_INPUT.objectives,
        initiatives: [],
        focusArea: "Revenue Growth",
        insight: "Recovered after rate limit.",
      },
      isFallback: false,
    });

    const result = await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: onDrafting }, vi.fn(),
      new AbortController().signal,
    );

    expect(onDrafting).toHaveBeenCalledOnce();
    expect(legacyRunner.runStrategyGenerationV2).toHaveBeenCalled();
    expect(result.isFallback).toBe(false);
    expect(result.data.insight).toContain("Recovered");
  });

  it("flushes filter buffer at stream end so trailing thinking is emitted", async () => {
    const stream = makeFakeStream({
      thinkingDeltas: ["Short tail."],
      toolInput: VALID_TOOL_INPUT,
    });
    const client = makeMockClient(stream);
    const onThinking = vi.fn();

    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: onThinking, drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
    );

    const allEmitted = onThinking.mock.calls.map((c) => c[0]).join("");
    expect(allEmitted).toContain("Short tail.");
  });

  it("scopeContext is included in the assembled system prompt when provided", async () => {
    const stream = makeFakeStream({ thinkingDeltas: [], toolInput: VALID_TOOL_INPUT });
    const client = makeMockClient(stream);
    const scopeCtx = "## OKR Altitude\nGenerate **team-level** objectives for the \"Product\" team.";

    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
      scopeCtx,
    );

    const callArgs = (client.messages.stream as any).mock.calls[0][0];
    expect(callArgs.system).toContain("## OKR Altitude");
    expect(callArgs.system).toContain("Product");
  });

  it("error fallback: forwards scopeContext to runStrategyGenerationV2", async () => {
    const networkError = new Error("APIError 500: server overloaded");
    const stream = makeFakeStream({
      thinkingDeltas: [],
      toolInput: VALID_TOOL_INPUT,
      streamError: networkError,
      throwAfterEvents: 1,
    });
    const client = makeMockClient(stream);
    const scopeCtx = "## OKR Altitude\nGenerate **team-level** objectives for the \"Growth\" team.";
    (legacyRunner.runStrategyGenerationV2 as any).mockResolvedValue({
      data: {
        objectives: VALID_TOOL_INPUT.objectives,
        initiatives: [],
        focusArea: "Revenue Growth",
        insight: "Fallback after stream error.",
      },
      isFallback: false,
    });

    await runStrategyGenerationStreaming(
      client, ctx.aiMessages, ctx.planStart, ctx.planEnd,
      { thinking: vi.fn(), drafting: vi.fn() }, vi.fn(),
      new AbortController().signal,
      scopeCtx,
    );

    // Verify the fallback call received the scopeContext as its 6th argument,
    // and the (defaulted) modelId as its 7th - runStrategyGenerationStreaming
    // forwards its own modelId param (Task 4 review follow-up) into the
    // fallback so both attempts request the same model.
    expect(legacyRunner.runStrategyGenerationV2).toHaveBeenCalledWith(
      client,
      ctx.aiMessages,
      ctx.planStart,
      ctx.planEnd,
      expect.any(Function),
      scopeCtx,
      AI_MODELS.sonnet,
    );
  });
});
