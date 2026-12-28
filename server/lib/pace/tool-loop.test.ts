import { describe, it, expect, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";

// invite-team-member tool (reachable via tools/index) transitively imports
// server/lib/auth.ts which has a boot guard requiring JWT_SECRET. Stub it so
// the tool-loop unit tests can run without any env vars.
vi.mock("../auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_stub"),
  getInvitationExpiry: vi.fn(() => new Date("2026-12-31T00:00:00.000Z")),
}));

// Card-bridge: mock getAgentAction so the enriched proposed_action event tests work.
// vi.hoisted avoids the TDZ trap (top-level const referenced inside a hoisted vi.mock factory).
// Partial mock (spread the real module) so the OTHER storage exports that paceTools'
// handlers transitively import (createAgentAction, getIntegrationByType, …) stay intact —
// only getAgentAction is overridden.
const { getAgentActionMock } = vi.hoisted(() => ({ getAgentActionMock: vi.fn() }));
vi.mock("../../storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../storage")>()),
  getAgentAction: (...a: any[]) => getAgentActionMock(...a),
}));

import { decideNextStep, buildActiveToolNames, schemasForToolNames, mergeLoadedTools, MAX_SKILLS_PER_TURN } from "./tool-loop";
import { coreToolNames, allSkillToolNames, STATIC_SKILLS } from "./skills/registry";
import { paceTools } from "./tools";

function makeMessage(content: Anthropic.ContentBlock[], stopReason: Anthropic.Message["stop_reason"]): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    content,
    model: "claude-sonnet-4-6",
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: null, cache_read_input_tokens: null },
  } as Anthropic.Message;
}

describe("decideNextStep", () => {
  it("returns done:true with text when stop_reason is end_turn", () => {
    const msg = makeMessage([{ type: "text", text: "Hello there" }], "end_turn");
    const result = decideNextStep(msg);
    expect(result.done).toBe(true);
    if (result.done) expect(result.text).toBe("Hello there");
  });

  it("returns done:false with toolUses when stop_reason is tool_use", () => {
    const msg = makeMessage(
      [
        { type: "text", text: "Let me check." },
        { type: "tool_use", id: "tu_1", name: "check_plan_overlap", input: { teamId: "t1" } },
      ],
      "tool_use",
    );
    const result = decideNextStep(msg);
    expect(result.done).toBe(false);
    if (!result.done) {
      expect(result.toolUses).toHaveLength(1);
      expect(result.toolUses[0].name).toBe("check_plan_overlap");
    }
  });

  it("concatenates multiple text blocks", () => {
    const msg = makeMessage(
      [
        { type: "text", text: "Part one. " },
        { type: "text", text: "Part two." },
      ],
      "end_turn",
    );
    const result = decideNextStep(msg);
    expect(result.done).toBe(true);
    if (result.done) expect(result.text).toBe("Part one. Part two.");
  });

  it("returns empty text when only tool_use blocks present", () => {
    const msg = makeMessage([{ type: "tool_use", id: "tu_1", name: "echo", input: {} }], "tool_use");
    const result = decideNextStep(msg);
    expect(result.done).toBe(false);
  });

  // Eng review D1+D10 (2026-05-08): explicit StopReason coverage.
  // D10 superseded D1's permissive pause_turn handling — pause_turn now
  // surfaces as a logged 'paused' warning regardless of content.
  it("treats pause_turn with tool_use blocks as done with 'paused' warning", () => {
    const msg = makeMessage(
      [{ type: "tool_use", id: "tu_1", name: "long_running_tool", input: {} }],
      "pause_turn",
    );
    const result = decideNextStep(msg);
    expect(result.done).toBe(true);
    if (result.done) expect(result.warning).toBe("paused");
  });

  it("treats pause_turn with zero tool_use blocks as done with 'paused' warning", () => {
    const msg = makeMessage([{ type: "text", text: "thinking..." }], "pause_turn");
    const result = decideNextStep(msg);
    expect(result.done).toBe(true);
    if (result.done) {
      expect(result.text).toBe("thinking...");
      expect(result.warning).toBe("paused");
    }
  });

  it("surfaces 'truncated' warning when stop_reason is max_tokens", () => {
    const msg = makeMessage([{ type: "text", text: "Partial response..." }], "max_tokens");
    const result = decideNextStep(msg);
    expect(result.done).toBe(true);
    if (result.done) {
      expect(result.text).toBe("Partial response...");
      expect(result.warning).toBe("truncated");
    }
  });

  it("surfaces 'refused' warning when stop_reason is refusal", () => {
    const msg = makeMessage([], "refusal");
    const result = decideNextStep(msg);
    expect(result.done).toBe(true);
    if (result.done) {
      expect(result.text).toBe("");
      expect(result.warning).toBe("refused");
    }
  });
});

import type { AnyPaceTool, ToolContext } from "./tools/types";
import { runToolLoop } from "./tool-loop";

function makeMockAnthropic(responses: Anthropic.Message[]) {
  let callIdx = 0;
  return {
    messages: {
      create: vi.fn(async () => {
        const r = responses[callIdx];
        callIdx++;
        return r;
      }),
    },
  } as unknown as Anthropic;
}

const emptyCtx: ToolContext = {
  workspaceId: "ws_test",
  userId: "u_test",
  userRole: "owner",
  conversationId: "c_test",
  auditActor: { userId: "u_test" },
};

describe("Pace turn recovery", () => {
  function turn(tool: AnyPaceTool, responses: Anthropic.Message[], signal?: AbortSignal) {
    const client = makeMockAnthropic(responses);
    return { client, result: runToolLoop({
      client, model: "test", system: "", initialMessages: [{ role: "user", content: "Go ahead" }],
      tools: [], toolRegistry: [tool], ctx: emptyCtx, abortSignal: signal,
    }) };
  }
  const action = (handler: AnyPaceTool["handler"]): AnyPaceTool => ({
    name: "create_task", description: "", parallelSafe: false, inputSchema: { type: "object" }, handler,
  });
  const use = (id: string, input: object): Anthropic.ToolUseBlock => ({ type: "tool_use", id, name: "create_task", input });
  const done = makeMessage([{ type: "text", text: "Done." }], "end_turn");

  it("executes a repeated write only once, even with reordered keys, and keeps distinct writes", async () => {
    const write = vi.fn(async () => ({ key: "ENG-1" }));
    const { client, result } = turn(action(write), [
      makeMessage([use("1", { title: "A", detail: { x: 1, y: 2 } }), use("2", { detail: { y: 2, x: 1 }, title: "A" })], "tool_use"),
      makeMessage([use("3", { title: "A", detail: { x: 1, y: 2 } }), use("4", { title: "B" })], "tool_use"), done,
    ]);
    expect((await result).toolCallsExecuted).toHaveLength(2);
    expect(write).toHaveBeenCalledTimes(2);
    const messages = vi.mocked(client.messages.create).mock.calls.at(-1)![0].messages;
    const outputs = messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === "tool_result");
    expect(outputs.map(o => o.tool_use_id)).toEqual(["1", "2", "3", "4"]);
    expect(outputs[1].content).toContain("ENG-1");
  });

  it("does not retry a write whose commit is uncertain in the same turn", async () => {
    const write = vi.fn(async () => { throw new Error("connection lost after insert"); });
    const { result } = turn(action(write), [makeMessage([use("1", {}), use("2", {})], "tool_use"), done]);
    expect((await result).toolCallsExecuted[0].error).toBeDefined();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("never reuses read results", async () => {
    const read = vi.fn(async () => ({}));
    await turn({ ...action(read), parallelSafe: true }, [makeMessage([use("1", {}), use("2", {})], "tool_use"), done]).result;
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("finishes a started write but stops before the next after cancellation", async () => {
    const controller = new AbortController();
    const write = vi.fn(async () => { controller.abort(); return { key: "ENG-1" }; });
    const { result } = turn(action(write), [makeMessage([use("1", { title: "A" }), use("2", { title: "B" })], "tool_use")], controller.signal);
    expect(await result).toMatchObject({ stopReason: "aborted", timedOut: false });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("does not start a model call if already cancelled", async () => {
    const { result, client } = turn(action(vi.fn()), [done], AbortSignal.abort());
    expect((await result).stopReason).toBe("aborted");
    expect(client.messages.create).not.toHaveBeenCalled();
  });

  it("keeps a provider failure private and distinguishes a pending approval from a completed action", async () => {
    const { result, client } = turn(action(async () => ({ status: "proposed", agentActionId: "a", summary: "Review" })),
      [makeMessage([use("1", {})], "tool_use")]);
    vi.mocked(client.messages.create).mockRejectedValueOnce(new Error("PRIVATE_PROVIDER_DETAIL"));
    const reply = await result;
    expect(reply.stopReason).toBe("api_error");
    expect(reply.finalText).toMatch(/approval/i);
    expect(reply.finalText).not.toMatch(/PRIVATE_PROVIDER_DETAIL|completed/i);
  });
});

describe("runToolLoop", () => {
  it("returns final text immediately when model stops without tool calls", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "text", text: "No tools needed." }], "end_turn"),
    ]);

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-haiku-4-5",
      system: "you are helpful",
      initialMessages: [{ role: "user", content: "hi" }],
      tools: [],
      toolRegistry: [],
      ctx: emptyCtx,
    });

    expect(result.finalText).toBe("No tools needed.");
    expect(result.iterations).toBe(0);
    expect(result.toolCallsExecuted).toHaveLength(0);
    expect(result.inputTokens).toBe(100);
    expect(result.outputTokens).toBe(50);
    expect(result.stopReason).toBe("end_turn");
    expect(result.hitIterationCap).toBe(false);
    expect(result.timedOut).toBe(false);
  });

  it("executes a single tool call and feeds the result back", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage(
        [
          { type: "text", text: "Let me check." },
          { type: "tool_use", id: "tu_1", name: "echo", input: { value: "hello" } },
        ],
        "tool_use",
      ),
      makeMessage([{ type: "text", text: "I got: hello" }], "end_turn"),
    ]);

    const echoTool: AnyPaceTool = {
      name: "echo",
      description: "echoes the input",
      inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"] },
      handler: async (input: any) => ({ echoed: input.value }),
      parallelSafe: true,
    };

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "you are helpful",
      initialMessages: [{ role: "user", content: "echo hello" }],
      tools: [{ name: "echo", description: "echoes", input_schema: echoTool.inputSchema }],
      toolRegistry: [echoTool],
      ctx: emptyCtx,
    });

    expect(result.finalText).toBe("I got: hello");
    expect(result.iterations).toBe(1);
    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("echo");
    expect(result.toolCallsExecuted[0].output).toEqual({ echoed: "hello" });
    expect(result.toolCallsExecuted[0].durationMs).toBeGreaterThanOrEqual(0);
    expect(result.inputTokens).toBe(200);
    expect(result.outputTokens).toBe(100);
  });

  it("runs write tools (parallelSafe:false) sequentially even when model requests both in one turn", async () => {
    const executionOrder: string[] = [];
    const writeATool: AnyPaceTool = {
      name: "write_a",
      description: "write",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        executionOrder.push("a-start");
        await new Promise((r) => setTimeout(r, 10));
        executionOrder.push("a-end");
        return { ok: true };
      },
      parallelSafe: false,
    };
    const writeBTool: AnyPaceTool = {
      name: "write_b",
      description: "write",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        executionOrder.push("b-start");
        return { ok: true };
      },
      parallelSafe: false,
    };
    const mockClient = makeMockAnthropic([
      makeMessage(
        [
          { type: "tool_use", id: "tu_a", name: "write_a", input: {} },
          { type: "tool_use", id: "tu_b", name: "write_b", input: {} },
        ],
        "tool_use",
      ),
      makeMessage([{ type: "text", text: "both done" }], "end_turn"),
    ]);

    await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "do both" }],
      tools: [],
      toolRegistry: [writeATool, writeBTool],
      ctx: emptyCtx,
    });

    // Sequential execution: a must fully finish before b starts
    expect(executionOrder).toEqual(["a-start", "a-end", "b-start"]);
  });

  it("stops at maxIterations and returns hitIterationCap:true", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "tool_use", id: "tu_1", name: "echo", input: {} }], "tool_use"),
      makeMessage([{ type: "tool_use", id: "tu_2", name: "echo", input: {} }], "tool_use"),
      makeMessage([{ type: "tool_use", id: "tu_3", name: "echo", input: {} }], "tool_use"),
    ]);

    const echoTool: AnyPaceTool = {
      name: "echo",
      description: "echo",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({ ok: true }),
      parallelSafe: true,
    };

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "loop forever" }],
      tools: [{ name: "echo", description: "echo", input_schema: echoTool.inputSchema }],
      toolRegistry: [echoTool],
      ctx: emptyCtx,
      maxIterations: 2,
    });

    expect(result.hitIterationCap).toBe(true);
    expect(result.iterations).toBe(2);
    expect(result.toolCallsExecuted).toHaveLength(2);
    expect(result.finalText).toContain("I hit my tool-call limit");
  });

  it("handles two sequential tool calls across iterations (A -> result -> B -> result -> stop)", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "tool_use", id: "tu_a", name: "tool_a", input: {} }], "tool_use"),
      makeMessage([{ type: "tool_use", id: "tu_b", name: "tool_b", input: {} }], "tool_use"),
      makeMessage([{ type: "text", text: "done" }], "end_turn"),
    ]);

    const calls: string[] = [];
    const mkTool = (name: string): AnyPaceTool => ({
      name,
      description: "",
      inputSchema: { type: "object", properties: {} },
      handler: async () => { calls.push(name); return { ok: true }; },
      parallelSafe: true,
    });

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [mkTool("tool_a"), mkTool("tool_b")],
      ctx: emptyCtx,
    });

    expect(calls).toEqual(["tool_a", "tool_b"]);
    expect(result.iterations).toBe(2);
    expect(result.toolCallsExecuted.map((c) => c.name)).toEqual(["tool_a", "tool_b"]);
    expect(result.finalText).toBe("done");
  });

  it("captures handler errors as is_error tool_results and lets the model recover", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "tool_use", id: "tu_1", name: "flaky", input: {} }], "tool_use"),
      makeMessage([{ type: "text", text: "recovered" }], "end_turn"),
    ]);

    const flakyTool: AnyPaceTool = {
      name: "flaky",
      description: "",
      inputSchema: { type: "object", properties: {} },
      handler: async () => { throw new Error("simulated handler failure"); },
      parallelSafe: true,
    };

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [flakyTool],
      ctx: emptyCtx,
    });

    expect(result.finalText).toBe("recovered");
    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].error).toBe("simulated handler failure");

    // Verify the mocked client received a tool_result with is_error:true
    const secondCall = (mockClient.messages.create as any).mock.calls[1][0];
    const userMsgContent = secondCall.messages[secondCall.messages.length - 1].content;
    const toolResult = userMsgContent.find((c: any) => c.type === "tool_result");
    expect(toolResult.is_error).toBe(true);
  });

  it("rejects an input that does not match the tool schema before the handler runs, and lets the model retry", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "tool_use", id: "tu_1", name: "echo", input: { value: 42 } }], "tool_use"),
      makeMessage([{ type: "tool_use", id: "tu_2", name: "echo", input: { value: "42" } }], "tool_use"),
      makeMessage([{ type: "text", text: "fixed it" }], "end_turn"),
    ]);

    const handler = vi.fn(async (input: any) => ({ echoed: input.value }));
    const echoTool: AnyPaceTool = {
      name: "echo",
      description: "",
      inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"] },
      handler,
      parallelSafe: true,
    };

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [echoTool],
      ctx: emptyCtx,
    });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ value: "42" }, expect.anything());
    expect(result.finalText).toBe("fixed it");
    expect(result.toolCallsExecuted[0].error).toBe(
      'Input for "echo" did not match its schema: value: expected string, got number. Fix the input and call the tool again.',
    );

    // The loop mutates one messages array, so read the first tool_result by position.
    const secondCall = (mockClient.messages.create as any).mock.calls[1][0];
    const toolResult = secondCall.messages[2].content.find((c: any) => c.tool_use_id === "tu_1");
    expect(toolResult.is_error).toBe(true);
    expect(JSON.parse(toolResult.content).error).toMatch(/value: expected string, got number/);
  });

  it("returns is_error tool_result when model calls unknown tool", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "tool_use", id: "tu_1", name: "nonexistent", input: {} }], "tool_use"),
      makeMessage([{ type: "text", text: "let me try something else" }], "end_turn"),
    ]);

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [],
      ctx: emptyCtx,
    });

    expect(result.finalText).toBe("let me try something else");
    expect(result.toolCallsExecuted[0].error).toBe("tool not found");
  });

  it("accumulates input+output tokens across all iterations", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "tool_use", id: "tu_1", name: "t", input: {} }], "tool_use"),
      makeMessage([{ type: "tool_use", id: "tu_2", name: "t", input: {} }], "tool_use"),
      makeMessage([{ type: "text", text: "ok" }], "end_turn"),
    ]);

    const tool: AnyPaceTool = {
      name: "t",
      description: "",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({}),
      parallelSafe: true,
    };

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [tool],
      ctx: emptyCtx,
    });

    // makeMessage returns 100 input / 50 output per call. 3 calls total.
    expect(result.inputTokens).toBe(300);
    expect(result.outputTokens).toBe(150);
  });

  it("passes cache_control on system prompt and last tool for prompt caching", async () => {
    const mockClient = makeMockAnthropic([
      makeMessage([{ type: "text", text: "hi" }], "end_turn"),
    ]);

    const tool: AnyPaceTool = {
      name: "t",
      description: "",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({}),
      parallelSafe: true,
    };

    await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "long system prompt",
      initialMessages: [{ role: "user", content: "hi" }],
      tools: [{ name: "t", description: "t", input_schema: tool.inputSchema }],
      toolRegistry: [tool],
      ctx: emptyCtx,
    });

    const firstCall = (mockClient.messages.create as any).mock.calls[0][0];
    // System prompt should be an array form with cache_control
    expect(Array.isArray(firstCall.system)).toBe(true);
    expect(firstCall.system[0]).toMatchObject({
      type: "text",
      text: "long system prompt",
      cache_control: { type: "ephemeral" },
    });
    // Last tool should have cache_control
    const tools = firstCall.tools;
    expect(tools[tools.length - 1].cache_control).toEqual({ type: "ephemeral" });
  });

  it("returns timedOut:true with partial tool results when total wall-clock elapses", async () => {
    // Mock an API that hangs longer than the timeout
    const mockClient = {
      messages: {
        create: vi.fn(async (args: any) => {
          // First call returns a tool_use quickly, subsequent calls hang
          const callNum = (mockClient.messages.create as any).mock.calls.length;
          if (callNum === 1) {
            return makeMessage([{ type: "tool_use", id: "tu_1", name: "t", input: {} }], "tool_use");
          }
          await new Promise((r) => setTimeout(r, 500)); // longer than our timeout
          return makeMessage([{ type: "text", text: "late" }], "end_turn");
        }),
      },
    } as unknown as Anthropic;

    const tool: AnyPaceTool = {
      name: "t",
      description: "",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({ fromA: true }),
      parallelSafe: true,
    };

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [tool],
      ctx: emptyCtx,
      totalTimeoutMs: 100, // force timeout on the hanging call
    });

    expect(result.timedOut).toBe(true);
    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].output).toEqual({ fromA: true });
    expect(result.finalText).toContain("I took too long");
  });

  it("eng-review 12A: state-first abort classification treats a plain post-abort rejection as a timeout, not an api_error", async () => {
    // Simulates a provider (e.g. openai-compat, T7) whose SDK does NOT shape its
    // abort errors like Anthropic's (no `.name`, no `.code`, not an
    // APIUserAbortError) - verified for openai@4 in node_modules/openai/error.js.
    // callWithAbort's own per-call timer fires controller.abort(); the mock
    // create() only rejects once the passed signal is aborted, with a plain,
    // unrelated error. Pre-Step-5c (error-shape-only classification), this would
    // surface as stopReason:"api_error" with the raw message. The state-first
    // check (controller.signal.aborted) reclassifies it as the timeout branch
    // instead - proving (and pinning down) the intended widening: any error
    // arriving after our own controller.abort() fires is now treated as an
    // abort, even one unrelated to the abort.
    const mockClient = {
      messages: {
        create: vi.fn((_params: unknown, opts?: { signal?: AbortSignal }) => {
          return new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
              reject(new Error("connection reset by peer"));
            });
          });
        }),
      },
    } as unknown as Anthropic;

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "" }],
      tools: [],
      toolRegistry: [],
      ctx: emptyCtx,
      perCallTimeoutMs: 10,
    });

    expect(result.stopReason).toBe("timeout");
    expect(result.timedOut).toBe(true);
    expect(result.finalText).toContain("I took too long");
  });
});

import { createWorkflowEventBus } from "./workflow-event-bus";

describe("runToolLoop — workflow extensions (Bucket 2)", () => {
  // Helper: builds a minimal RunToolLoopParams against a mocked Anthropic client.
  // (Adapt to project-existing helpers if they exist; otherwise inline minimal stubs.)

  it("eng A5: result.totalDurationMs is set on happy path", async () => {
    // Mock Anthropic to return end_turn immediately
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const before = Date.now();
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "you are a test",
      initialMessages: [{ role: "user", content: "hi" }],
      tools: [],
      toolRegistry: [],
      ctx: minimalCtx(),
    });
    expect(result.totalDurationMs).toBeGreaterThanOrEqual(0);
    expect(result.totalDurationMs).toBeLessThan(Date.now() - before + 100);
  });

  it("eng A5: totalDurationMs is set on iteration-cap return path", async () => {
    const fakeClient = makeFakeAnthropicClient(
      Array.from({ length: 12 }, () => ({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "tu_x", name: "noop_tool", input: {} }],
      })),
    );
    const noopTool = makeToolStub("noop_tool", () => ({ ok: true }), true);
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [noopTool.def],
      toolRegistry: [noopTool.tool],
      ctx: minimalCtx(),
      maxIterations: 4,
    });
    expect(result.hitIterationCap).toBe(true);
    expect(result.totalDurationMs).toBeGreaterThanOrEqual(0);
  });

  it("codex X6: cap stays at 8 when bus has no active workflow (despite name appearing in toolCallsExecuted)", async () => {
    // Anthropic emits plan_workflow but handler throws (schema reject), so bus is empty.
    // The loop's array contains a "plan_workflow" entry; cap must NOT raise.
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_pw", name: "plan_workflow", input: { broken: true } }] },
      ...Array.from({ length: 9 }, () => ({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "tu_n", name: "noop_tool", input: {} }],
      })),
    ]);
    const planWorkflowStub = makeToolStub("plan_workflow", () => { throw new Error("invalid"); }, false);
    const noopTool = makeToolStub("noop_tool", () => ({ ok: true }), true);
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);  // never gets onWorkflowPlanned
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [planWorkflowStub.def, noopTool.def],
      toolRegistry: [planWorkflowStub.tool, noopTool.tool],
      ctx: { ...minimalCtx(), events: bus },
      maxIterations: 8,  // default
    });
    // With cap at 8 (NOT raised to 20), should hit cap after ~8 iterations
    expect(result.hitIterationCap).toBe(true);
    expect(result.iterations).toBeLessThanOrEqual(8);
    expect(bus.hasActiveWorkflow()).toBe(false);
  });

  it("eng A5 + bus-driven cap: cap raises to 20 once bus.hasActiveWorkflow() returns true", async () => {
    const fakeClient = makeFakeAnthropicClient(
      Array.from({ length: 22 }, () => ({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "tu_n", name: "noop_tool", input: {} }],
      })),
    );
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    bus.onWorkflowPlanned({
      workflowId: "wf-test",
      goal: "test workflow goal",
      steps: [{ id: "step-1", label: "first step label" }, { id: "step-2", label: "second step label" }],
    });
    const noopTool = makeToolStub("noop_tool", () => ({ ok: true }), true);
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [noopTool.def],
      toolRegistry: [noopTool.tool],
      ctx: { ...minimalCtx(), events: bus },
    });
    // Cap raised to 20, so iteration count can exceed 8
    expect(result.iterations).toBeGreaterThan(8);
    expect(result.iterations).toBeLessThanOrEqual(20);
  });

  it("eng A5: events callbacks fire for non-meta tool calls", async () => {
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_n", name: "noop_tool", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const noopTool = makeToolStub("noop_tool", () => ({ ok: true }), true);
    const onToolStarted = vi.fn();
    const onToolCompleted = vi.fn();
    await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [noopTool.def],
      toolRegistry: [noopTool.tool],
      ctx: {
        ...minimalCtx(),
        events: {
          hasActiveWorkflow: () => false,
          validateStepId: () => false,
          shouldAbortForRetryStorm: () => false,
          onWorkflowPlanned: () => true,
          onStepUpdated: vi.fn(),
          onToolStarted,
          onToolCompleted,
          onProposedAction: vi.fn(),
        },
      },
    });
    expect(onToolStarted).toHaveBeenCalledWith(expect.objectContaining({ name: "noop_tool" }));
    expect(onToolCompleted).toHaveBeenCalledWith(expect.objectContaining({ name: "noop_tool", ok: true }));
  });

  it("codex X5: meta-tool priority dispatch — plan_workflow runs BEFORE parallel reads in same turn", async () => {
    // Anthropic emits plan_workflow + parallelSafe read in one response. Track order via timestamps.
    const fakeClient = makeFakeAnthropicClient([
      {
        stop_reason: "tool_use",
        content: [
          { type: "tool_use", id: "tu_pw", name: "plan_workflow", input: { goal: "test goal min ten chars", steps: [{ id: "step-1", label: "first step label" }, { id: "step-2", label: "second step label" }] } },
          { type: "tool_use", id: "tu_read", name: "noop_read", input: {} },
        ],
      },
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const order: string[] = [];
    const planWorkflowStub = makeToolStub("plan_workflow", async () => { order.push("plan_workflow"); return { acknowledged: true, workflowId: "wf-x", stepCount: 2 }; }, false);
    const readStub = makeToolStub("noop_read", async () => { order.push("noop_read"); return { ok: true }; }, true);
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [planWorkflowStub.def, readStub.def],
      toolRegistry: [planWorkflowStub.tool, readStub.tool],
      ctx: { ...minimalCtx(), events: bus },
    });
    expect(order).toEqual(["plan_workflow", "noop_read"]);
  });

  it("codex X8: ProposedSentinel in tool output fires onProposedAction event mid-loop", async () => {
    getAgentActionMock.mockReset();
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_w", name: "slack_dm_stub", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const slackStub = makeToolStub("slack_dm_stub", () => ({
      status: "proposed",
      agentActionId: "aa-123",
      summary: "Slack DM to KR owner",
    }), false);
    const onProposedAction = vi.fn();
    await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [slackStub.def],
      toolRegistry: [slackStub.tool],
      ctx: {
        ...minimalCtx(),
        events: {
          hasActiveWorkflow: () => false,
          validateStepId: () => false,
          shouldAbortForRetryStorm: () => false,
          onWorkflowPlanned: () => true,
          onStepUpdated: vi.fn(),
          onToolStarted: vi.fn(),
          onToolCompleted: vi.fn(),
          onProposedAction,
        },
      },
    });
    expect(onProposedAction).toHaveBeenCalledWith({
      agentActionId: "aa-123",
      summary: "Slack DM to KR owner",
      kind: "slack_dm_stub",
    });
  });

  // Card-bridge: proposed_action enrichment tests (Task 1)
  // Each test resets the mock so getAgentActionMock from a previous test never leaks.

  it("card-bridge: enriches the proposed_action event with actionType/actionPayload/expiresAt from getAgentAction", async () => {
    getAgentActionMock.mockReset();
    const expiresAt = new Date("2099-01-01T00:00:00.000Z");
    getAgentActionMock.mockResolvedValue({
      id: "aa_1",
      actionType: "composio_execute",
      actionPayload: {
        catalogKey: "notion",
        composioActionName: "NOTION_CREATE_NOTION_PAGE",
        template: "createRecord",
        params: { title: "X" },
      },
      expiresAt,
      linkedInitiativeId: null,
      linkedKeyResultId: "kr_1",
    });
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_w", name: "notion_create_notion_page", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const writeStub = makeToolStub("notion_create_notion_page", () => ({
      status: "proposed",
      agentActionId: "aa_1",
      summary: "Create in notion: title=X",
    }), false);
    const onProposedAction = vi.fn();
    await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [writeStub.def],
      toolRegistry: [writeStub.tool],
      ctx: {
        ...minimalCtx(),
        events: {
          hasActiveWorkflow: () => false,
          validateStepId: () => false,
          shouldAbortForRetryStorm: () => false,
          onWorkflowPlanned: () => true,
          onStepUpdated: vi.fn(),
          onToolStarted: vi.fn(),
          onToolCompleted: vi.fn(),
          onProposedAction,
        },
      },
    });
    expect(onProposedAction).toHaveBeenCalledWith(
      expect.objectContaining({
        agentActionId: "aa_1",
        kind: "notion_create_notion_page",
        actionType: "composio_execute",
        actionPayload: expect.objectContaining({ composioActionName: "NOTION_CREATE_NOTION_PAGE" }),
        expiresAt: "2099-01-01T00:00:00.000Z",
        linked: true,
      }),
    );
  });

  it("card-bridge: falls back to a thin proposed_action event when getAgentAction returns null (no throw)", async () => {
    getAgentActionMock.mockReset();
    getAgentActionMock.mockResolvedValue(null);
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_w", name: "x_create_y", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const writeStub = makeToolStub("x_create_y", () => ({
      status: "proposed",
      agentActionId: "aa_2",
      summary: "s",
    }), false);
    const onProposedAction = vi.fn();
    await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [writeStub.def],
      toolRegistry: [writeStub.tool],
      ctx: {
        ...minimalCtx(),
        events: {
          hasActiveWorkflow: () => false,
          validateStepId: () => false,
          shouldAbortForRetryStorm: () => false,
          onWorkflowPlanned: () => true,
          onStepUpdated: vi.fn(),
          onToolStarted: vi.fn(),
          onToolCompleted: vi.fn(),
          onProposedAction,
        },
      },
    });
    expect(onProposedAction).toHaveBeenCalledWith({ agentActionId: "aa_2", summary: "s", kind: "x_create_y" });
    // Exactly 3 keys — no actionType/actionPayload/expiresAt in the thin fallback
    expect(Object.keys(onProposedAction.mock.calls[0][0])).toHaveLength(3);
  });

  it("card-bridge: falls back to thin proposed_action event when getAgentAction throws (transient DB error)", async () => {
    getAgentActionMock.mockReset();
    getAgentActionMock.mockRejectedValue(new Error("db down"));
    const fakeClient = makeFakeAnthropicClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_w", name: "x_throw_y", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] },
    ]);
    const writeStub = makeToolStub("x_throw_y", () => ({
      status: "proposed",
      agentActionId: "aa_throw",
      summary: "throw summary",
    }), false);
    const onProposedAction = vi.fn();
    const onToolCompleted = vi.fn();
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [writeStub.def],
      toolRegistry: [writeStub.tool],
      ctx: {
        ...minimalCtx(),
        events: {
          hasActiveWorkflow: () => false,
          validateStepId: () => false,
          shouldAbortForRetryStorm: () => false,
          onWorkflowPlanned: () => true,
          onStepUpdated: vi.fn(),
          onToolStarted: vi.fn(),
          onToolCompleted,
          onProposedAction,
        },
      },
    });
    // Loop must resolve normally — no throw
    expect(result.finalText).toBe("done");
    // Thin event emitted (3 keys: agentActionId, summary, kind)
    expect(onProposedAction).toHaveBeenCalledWith({
      agentActionId: "aa_throw",
      summary: "throw summary",
      kind: "x_throw_y",
    });
    expect(Object.keys(onProposedAction.mock.calls[0][0])).toHaveLength(3);
    // onToolCompleted fired exactly once with ok:true for the tool that succeeded
    expect(onToolCompleted).toHaveBeenCalledTimes(1);
    expect(onToolCompleted).toHaveBeenCalledWith(expect.objectContaining({ ok: true, name: "x_throw_y" }));
  });

  it("codex X11: abortSignal aborts loop at next iteration boundary", async () => {
    const fakeClient = makeFakeAnthropicClient(
      Array.from({ length: 20 }, () => ({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "tu_n", name: "noop_tool", input: {} }],
      })),
    );
    const noopTool = makeToolStub("noop_tool", () => ({ ok: true }), true);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);  // abort after first iteration
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [noopTool.def],
      toolRegistry: [noopTool.tool],
      ctx: { ...minimalCtx(), abortSignal: controller.signal },
    });
    expect(result.stopReason).toMatch(/abort/i);
    expect(result.iterations).toBeLessThan(20);
  });

  it("codex X19: retry storm flag triggers loop abort", async () => {
    // Anthropic keeps calling plan_workflow despite rejection. Bus increments rejectedSecondCallCount.
    const fakeClient = makeFakeAnthropicClient(
      Array.from({ length: 10 }, () => ({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "tu_pw", name: "plan_workflow", input: { goal: "test goal min ten chars", steps: [{ id: "step-1", label: "first step label" }, { id: "step-2", label: "second step label" }] } }],
      })),
    );
    const write = vi.fn();
    const bus = createWorkflowEventBus(write);
    const planWorkflowStub = makeToolStub("plan_workflow", async (input, ctx) => {
      const accepted = ctx.events!.onWorkflowPlanned({ workflowId: "wf-x", goal: (input as any).goal, steps: (input as any).steps });
      return { acknowledged: accepted, workflowId: accepted ? "wf-x" : "", stepCount: accepted ? 2 : 0 };
    }, false);
    const result = await runToolLoop({
      client: fakeClient,
      model: "claude-haiku-4-5",
      system: "test",
      initialMessages: [{ role: "user", content: "x" }],
      tools: [planWorkflowStub.def],
      toolRegistry: [planWorkflowStub.tool],
      ctx: { ...minimalCtx(), events: bus },
    });
    expect(result.stopReason).toMatch(/retry|abort/i);
    expect(bus.shouldAbortForRetryStorm()).toBe(true);
  });
});

// === Test helpers ===
// These should already exist in the file from Phase 1-4 tests; reuse them.
// If they don't exist, add minimal versions:

function makeFakeAnthropicClient(responses: any[]) {
  let i = 0;
  return {
    messages: {
      // Small macrotask yield so abort-via-setTimeout has a chance to interleave
      // between iterations in tests (without slowing happy-path tests measurably).
      create: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 10));
        return {
          ...responses[i++],
          usage: { input_tokens: 10, output_tokens: 5 },
        };
      }),
    },
  } as any;
}

function makeToolStub(name: string, fn: (input: any, ctx: any) => unknown | Promise<unknown>, parallelSafe: boolean) {
  return {
    def: { name, description: name, input_schema: { type: "object", properties: {} } },
    tool: { name, description: name, inputSchema: { type: "object", properties: {} }, parallelSafe, handler: fn },
  };
}

function minimalCtx() {
  return {
    workspaceId: "ws-1",
    userId: "u-1",
    userRole: "owner",
    conversationId: "conv-1",
    auditActor: { userId: "u-1" },
  } as any;
}

describe("R1 active-tool seeding", () => {
  it("seeds core-only in lazy mode, full set in legacy mode", () => {
    const lazy = buildActiveToolNames({ lazyMode: true });
    expect(lazy).toEqual(coreToolNames());

    const legacy = buildActiveToolNames({ lazyMode: false });
    expect(legacy.length).toBeGreaterThan(coreToolNames().length); // all 28
  });

  it("resolves schemas core-first, in registry order", () => {
    const schemas = schemasForToolNames(coreToolNames(), paceTools);
    expect(schemas[0].name).toBe(coreToolNames()[0]);
    expect(schemas.map((s) => s.name)).toEqual(coreToolNames());
  });

  it("skips unresolved tool names and carries the Anthropic input_schema shape", () => {
    const schemas = schemasForToolNames(["nonexistent_tool", coreToolNames()[0]], paceTools);
    expect(schemas).toHaveLength(1);                 // unknown name dropped
    expect(schemas[0].name).toBe(coreToolNames()[0]);
    expect(schemas[0]).toHaveProperty("input_schema"); // snake_case wire field present
  });
});

describe("R1 merge + within-turn ceiling", () => {
  it("appends loaded tools after the existing prefix, deduped", () => {
    const state = { activeToolNames: [...coreToolNames()], loadedSkills: [] as string[] };
    const r = mergeLoadedTools(state, { skills: ["linear"], toolNames: ["search_linear_issues", "linear_create_issues"] });
    expect(r.refused).toBe(false);
    expect(state.activeToolNames.slice(-2)).toEqual(["search_linear_issues", "linear_create_issues"]);
    expect(state.loadedSkills).toEqual(["linear"]);
  });

  it("refuses beyond the per-turn ceiling instead of evicting", () => {
    const state = { activeToolNames: [...coreToolNames()], loadedSkills: [] as string[] };
    const names = ["a","b","c","d","e","f","g"];
    let lastRefused = false;
    for (const n of names) {
      lastRefused = mergeLoadedTools(state, { skills: [n], toolNames: [`tool_${n}`] }).refused;
    }
    expect(MAX_SKILLS_PER_TURN).toBe(6);
    expect(lastRefused).toBe(true);                       // the 7th is refused
    expect(state.loadedSkills.length).toBe(MAX_SKILLS_PER_TURN);
    expect(state.activeToolNames).toContain("tool_a");     // nothing evicted, 'a' still present
    expect(state.activeToolNames).toContain("tool_f"); // the 6th was accepted (proves we didn't refuse too early)
    expect(state.activeToolNames).not.toContain("tool_g"); // the refused 7th never merged
  });
});

describe("R1 flag-off byte-parity (regression)", () => {
  it("buildActiveToolNames legacy returns the full toolset incl load_skill", () => {
    const names = buildActiveToolNames({ lazyMode: false });
    expect(names).toEqual(allSkillToolNames());
    expect(names).toContain("search_jira_issues"); // an integration tool present without loading
    expect(names).toContain("load_skill");          // registered but harmless in legacy mode
  });

  it("legacy mode sends params.tools VERBATIM to the model (IRON RULE)", async () => {
    const customTools = [
      { name: "echo", description: "echoes", input_schema: { type: "object", properties: {} } },
    ] as const;

    let capturedTools: any;
    const client = {
      messages: {
        create: vi.fn(async (args: any) => {
          capturedTools = args.tools;
          // Return a plain end_turn message so the loop ends immediately
          return makeMessage([{ type: "text", text: "done" }], "end_turn");
        }),
      },
    };

    await runToolLoop({
      client: client as any,
      model: "claude-haiku-4-5",
      system: "s",
      initialMessages: [{ role: "user", content: "hi" }],
      tools: customTools as any,
      toolRegistry: [],
      ctx: {
        workspaceId: "ws1",
        userId: "u1",
        userRole: "owner",
        conversationId: "c1",
        auditActor: { userId: "u1" },
        // NOTE: skillRegistry intentionally UNDEFINED → legacy mode
      } as any,
    });

    // The loop wraps tools via buildCachedTools (adds cache_control to the last tool) but does
    // NOT add/remove/reorder tools in legacy mode. Assert the names + order are preserved.
    expect(capturedTools).toBeDefined();
    expect((capturedTools as any[]).map((t: any) => t.name)).toEqual(
      customTools.map((t) => t.name),
    );
    expect(capturedTools.length).toBe(customTools.length);
  });
});

describe("R1 lazy mode enforcement — load-then-use guard", () => {
  it("lazy mode: enforces load-then-use — an unloaded tool call gets a guiding error, not execution", async () => {
    // Registry: core + linear (linear is NOT pre-loaded — seeded core-only)
    const registry = STATIC_SKILLS.filter((s) => ["core", "linear"].includes(s.name));

    // Two scripted Anthropic responses:
    //   Response 1 = model tries to call search_linear_issues WITHOUT loading the skill first
    //   Response 2 = model stops after seeing the error
    const mockClient = makeMockAnthropic([
      makeMessage(
        [{
          type: "tool_use",
          id: "tu_lin_unloaded",
          // A free tool: the agent-action ones are paid, absent from the public copy.
          name: "search_linear_issues",
          input: { query: "metrics" },
        }],
        "tool_use",
      ),
      makeMessage(
        [{ type: "text", text: "I need to load the linear skill first — please load it and retry." }],
        "end_turn",
      ),
    ]);

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-haiku-4-5",
      system: "test lazy guard",
      initialMessages: [{ role: "user", content: "find the linear issue about metrics" }],
      tools: schemasForToolNames(coreToolNames(), paceTools),
      toolRegistry: paceTools,
      ctx: {
        workspaceId: "ws1",
        userId: "u1",
        userRole: "owner",
        conversationId: "c1",
        auditActor: { userId: "u1" },
        skillRegistry: registry,
      } as any,
    });

    // The call should appear in toolCallsExecuted (the guard records it)
    const linearCall = result.toolCallsExecuted.find((c) => c.name === "search_linear_issues");
    expect(linearCall).toBeDefined();
    // The guard must fire and produce an error message — NOT execute the real handler
    expect(linearCall?.error).toMatch(/isn't loaded|load_skill/i);
    // The handler output should be null (guard short-circuited before handler ran)
    expect(linearCall?.output).toBeNull();
  });
});

describe("alwaysOnToolNames — every registry tool has a schema offered to the model (review Critical)", () => {
  // A skill-less registry tool (no STATIC_SKILL owns it) — exactly the shape of the
  // flag-gated tracked-metric tools. Without alwaysOnToolNames the lazy snapshot gate
  // would reject it AND its schema would never be derived → hallucinated-call error.
  const skilllessTool: AnyPaceTool = {
    name: "track_metric_fake",
    description: "skill-less always-on tool",
    inputSchema: { type: "object", properties: {} },
    handler: vi.fn(async () => ({ status: "ok" })),
  };
  const registry = [...paceTools, skilllessTool];

  it("lazy/composio mode: seeds the skill-less name → schema is OFFERED and the gate authorizes execution", async () => {
    const captured: any[] = [];
    const client = {
      messages: {
        create: vi.fn(async (args: any) => {
          captured.push(args.tools);
          // Turn 1: model calls the skill-less tool; Turn 2: it stops.
          if ((client.messages.create as any).mock.calls.length === 1) {
            return makeMessage([{ type: "tool_use", id: "tu_tm", name: "track_metric_fake", input: {} }], "tool_use");
          }
          return makeMessage([{ type: "text", text: "done" }], "end_turn");
        }),
      },
    };

    const result = await runToolLoop({
      client: client as any,
      model: "claude-haiku-4-5",
      system: "s",
      initialMessages: [{ role: "user", content: "track wau" }],
      // Lazy mode derives schemas from the registry by name, so `tools` is ignored here.
      tools: schemasForToolNames(coreToolNames(), registry),
      toolRegistry: registry,
      alwaysOnToolNames: ["track_metric_fake"],
      ctx: {
        workspaceId: "ws1", userId: "u1", userRole: "owner", conversationId: "c1",
        auditActor: { userId: "u1" },
        skillRegistry: STATIC_SKILLS.filter((s) => s.name === "core"), // lazy mode
      } as any,
    });

    // 1. The schema was OFFERED to the model on the first call (derived from the registry).
    const firstCallToolNames = (captured[0] as any[]).map((t) => t.name);
    expect(firstCallToolNames).toContain("track_metric_fake");
    // 2. The per-iteration gate AUTHORIZED it (no "isn't loaded" guard error) and the handler RAN.
    const call = result.toolCallsExecuted.find((c) => c.name === "track_metric_fake");
    expect(call).toBeDefined();
    expect(call?.error).toBeUndefined();
    expect(skilllessTool.handler).toHaveBeenCalled();
    // 3. cache_control IRON RULE: the marker lands on the actual LAST offered tool.
    const offered = captured[0] as any[];
    expect(offered[offered.length - 1].cache_control).toEqual({ type: "ephemeral" });
    expect(offered.slice(0, -1).every((t) => t.cache_control === undefined)).toBe(true);
  });

  it("every tool in the assembled registry resolves to a schema in lazy mode (no orphans)", () => {
    // Union of core + every skill's tools + the always-on extras = what the loop can
    // ever surface in lazy mode. Each must resolve to a schema from the registry.
    const reachable = [...allSkillToolNames(), "track_metric_fake"];
    const schemas = schemasForToolNames(reachable, registry);
    expect(schemas.map((s) => s.name)).toEqual(reachable);
    // And the always-on extra specifically (the bug) is present.
    expect(schemas.find((s) => s.name === "track_metric_fake")).toBeDefined();
  });

  it("flag-off byte-parity: omitting alwaysOnToolNames seeds core-only (no extras leak)", async () => {
    const captured: any[] = [];
    const client = {
      messages: { create: vi.fn(async (args: any) => { captured.push(args.tools); return makeMessage([{ type: "text", text: "done" }], "end_turn"); }) },
    };
    await runToolLoop({
      client: client as any,
      model: "claude-haiku-4-5",
      system: "s",
      initialMessages: [{ role: "user", content: "hi" }],
      tools: schemasForToolNames(coreToolNames(), registry),
      toolRegistry: registry,
      // alwaysOnToolNames intentionally OMITTED
      ctx: {
        workspaceId: "ws1", userId: "u1", userRole: "owner", conversationId: "c1",
        auditActor: { userId: "u1" },
        skillRegistry: STATIC_SKILLS.filter((s) => s.name === "core"),
      } as any,
    });
    const names = (captured[0] as any[]).map((t) => t.name);
    expect(names).toEqual(coreToolNames());
    expect(names).not.toContain("track_metric_fake");
  });
});
