/**
 * Provider conformance: the SAME conversation scripted through (a) a fake
 * Anthropic backend and (b) the OpenAICompatClient over a fake OpenAI backend
 * must produce equivalent runToolLoop results. This suite is the contract that
 * keeps tool calling reliable across providers (PIVOT_ASSESSMENT §4.5).
 *
 * This file is loop-level: it proves both providers drive runToolLoop to the
 * same outcome. Request-shape fidelity (system flattening, input_schema ->
 * parameters, max_completion_tokens naming, role:"tool" message ordering) is
 * pinned client-level in openai-compat.test.ts, not here - read that file for
 * what this one does not re-prove.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const oaCreate = vi.fn();
vi.mock("openai", () => ({
  default: class FakeOpenAI {
    chat = { completions: { create: (p: unknown, o?: unknown) => oaCreate(p, o) } };
    constructor(_: unknown) {}
  },
}));

import type Anthropic from "@anthropic-ai/sdk";
import { runToolLoop } from "../pace/tool-loop";
import type { RunToolLoopResult } from "../pace/tool-loop";
import { OpenAICompatClient } from "./openai-compat";
import type { ModelClient } from "./provider";
import type { AnyPaceTool, ToolContext } from "../pace/tools/types";

const echoTool: AnyPaceTool = {
  name: "echo",
  description: "echoes its input",
  inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
  handler: async (input) => ({ echoed: (input as any).q }),
};
const ctx: ToolContext = {
  workspaceId: "ws-1", userId: "u-1", userRole: "editor", conversationId: "c-1",
  auditActor: { userId: "u-1" },
};
const baseParams = {
  model: "test-model", system: "You are a test.", toolRegistry: [echoTool],
  tools: [{ name: echoTool.name, description: echoTool.description, input_schema: echoTool.inputSchema }],
  ctx,
} as const;

// Typed against the real Anthropic.Message shape so a fixture that drifts from
// what runToolLoop actually consumes fails to compile, not silently passes.
function anthropicUsage(input_tokens: number, output_tokens: number): Anthropic.Usage {
  return {
    input_tokens, output_tokens,
    cache_creation: null, cache_creation_input_tokens: null,
    cache_read_input_tokens: null, server_tool_use: null, service_tier: null,
  };
}
function fakeAnthropic(responses: Anthropic.Message[]): ModelClient {
  let i = 0;
  return { messages: { create: async () => responses[Math.min(i++, responses.length - 1)] } };
}
function anthropicText(text: string, stop: Anthropic.StopReason = "end_turn"): Anthropic.Message {
  return { id: "m", type: "message", role: "assistant", model: "test-model",
    content: [{ type: "text", text, citations: null }], stop_reason: stop, stop_sequence: null,
    usage: anthropicUsage(10, 5) };
}
function anthropicToolUse(id: string, name: string, input: unknown, stop: Anthropic.StopReason = "tool_use"): Anthropic.Message {
  return { id: "m", type: "message", role: "assistant", model: "test-model",
    content: [{ type: "tool_use", id, name, input }], stop_reason: stop, stop_sequence: null,
    usage: anthropicUsage(10, 5) };
}
// OpenAI-side fixtures stay structurally typed (not nominally against
// OpenAI.ChatCompletion): openai-compat.ts reads the response entirely through
// `(response as any)` casts (openai-compat.ts:117,124,135), so nominally typing
// the mock input doesn't chain into any type-checked contract - it would only
// add boilerplate (`created`, `object`, per-choice `index`, `logprobs`,
// message `refusal`) unrelated to what these tests exercise. openai-compat.ts's
// own fixtures (okText et al.) follow the same convention.
function openaiText(text: string, finish = "stop") {
  return { id: "c", model: "test-model",
    choices: [{ message: { role: "assistant", content: text }, finish_reason: finish }],
    usage: { prompt_tokens: 10, completion_tokens: 5 } };
}
function openaiToolCall(id: string, name: string, args: string, finish = "tool_calls") {
  return { id: "c", model: "test-model",
    choices: [{ message: { role: "assistant", content: null,
      tool_calls: [{ id, type: "function", function: { name, arguments: args } }] },
      finish_reason: finish }],
    usage: { prompt_tokens: 10, completion_tokens: 5 } };
}

// Structural equivalence: beyond the per-field assertions each scenario makes,
// this compares the FULL RunToolLoopResult across both providers so any
// unasserted field (e.g. stopReason, hitIterationCap, timedOut) that quietly
// diverges gets caught too, not just the fields a scenario happened to name.
// Wall-clock fields are normalized since they are never expected to match.
function normalizeResult(r: RunToolLoopResult) {
  return {
    ...r,
    totalDurationMs: 0,
    toolCallsExecuted: r.toolCallsExecuted.map((c) => ({ ...c, durationMs: 0 })),
  };
}

beforeEach(() => { oaCreate.mockReset(); });

describe("provider conformance - same scenario, same loop outcome", () => {
  it("plain answer", async () => {
    const a = await runToolLoop({ ...baseParams, client: fakeAnthropic([anthropicText("hello")]), initialMessages: [{ role: "user", content: "hi" }] });
    oaCreate.mockResolvedValueOnce(openaiText("hello"));
    const b = await runToolLoop({ ...baseParams, client: new OpenAICompatClient({ apiKey: "k" }), initialMessages: [{ role: "user", content: "hi" }] });
    for (const r of [a, b]) {
      expect(r.finalText).toBe("hello");
      expect(r.iterations).toBe(0);
      expect(r.stopReason).toBe("end_turn");
      expect(r.inputTokens).toBe(10);
    }
    expect(normalizeResult(b)).toEqual(normalizeResult(a));
  });

  it("one tool round-trip: identical tool inputs and final text", async () => {
    const a = await runToolLoop({ ...baseParams,
      client: fakeAnthropic([anthropicToolUse("tu1", "echo", { q: "ping" }), anthropicText("pong")]),
      initialMessages: [{ role: "user", content: "use the tool" }] });
    oaCreate
      .mockResolvedValueOnce(openaiToolCall("tu1", "echo", '{"q":"ping"}'))
      .mockResolvedValueOnce(openaiText("pong"));
    const b = await runToolLoop({ ...baseParams, client: new OpenAICompatClient({ apiKey: "k" }),
      initialMessages: [{ role: "user", content: "use the tool" }] });
    for (const r of [a, b]) {
      expect(r.finalText).toBe("pong");
      expect(r.iterations).toBe(1);
      expect(r.toolCallsExecuted).toHaveLength(1);
      expect(r.toolCallsExecuted[0]).toMatchObject({ name: "echo", input: { q: "ping" }, output: { echoed: "ping" } });
      expect(r.inputTokens).toBe(20);
      expect(r.outputTokens).toBe(10);
    }
    expect(normalizeResult(b)).toEqual(normalizeResult(a));
    // The adapter must have threaded the tool result back as a role:"tool" message:
    const secondCall = oaCreate.mock.calls[1][0];
    const toolMsg = secondCall.messages.find((m: any) => m.role === "tool");
    expect(toolMsg).toMatchObject({ tool_call_id: "tu1" });
    expect(toolMsg.content).toContain('"echoed":"ping"');
  });

  it("truncation surfaces as warning on both providers", async () => {
    const a = await runToolLoop({ ...baseParams, client: fakeAnthropic([anthropicText("cut off", "max_tokens")]), initialMessages: [{ role: "user", content: "x" }] });
    oaCreate.mockResolvedValueOnce(openaiText("cut off", "length"));
    const b = await runToolLoop({ ...baseParams, client: new OpenAICompatClient({ apiKey: "k" }), initialMessages: [{ role: "user", content: "x" }] });
    for (const r of [a, b]) expect(r.warning).toBe("truncated");
    expect(normalizeResult(b)).toEqual(normalizeResult(a));
  });

  it("truncated mid-tool-call: finish_reason length / stop_reason max_tokens WITH a populated tool_calls array still surfaces warning:truncated on both providers (T7 12-cell matrix, integrity outranks payload)", async () => {
    const a = await runToolLoop({ ...baseParams,
      client: fakeAnthropic([anthropicToolUse("tu-trunc", "echo", { q: "cut" }, "max_tokens")]),
      initialMessages: [{ role: "user", content: "x" }] });
    oaCreate.mockResolvedValueOnce(openaiToolCall("tu-trunc", "echo", '{"q":"cut"}', "length"));
    const b = await runToolLoop({ ...baseParams, client: new OpenAICompatClient({ apiKey: "k" }),
      initialMessages: [{ role: "user", content: "x" }] });
    for (const r of [a, b]) {
      expect(r.warning).toBe("truncated");
      // A truncated tool call must never be dispatched as a completed tool use.
      expect(r.toolCallsExecuted).toHaveLength(0);
      expect(r.iterations).toBe(0);
    }
    expect(normalizeResult(b)).toEqual(normalizeResult(a));
  });

  it("junk tool arguments on openai degrade to a graceful api_error result (never a crash)", async () => {
    oaCreate.mockResolvedValueOnce(openaiToolCall("t", "echo", "{broken"));
    const r = await runToolLoop({ ...baseParams, client: new OpenAICompatClient({ apiKey: "k" }), initialMessages: [{ role: "user", content: "x" }] });
    expect(r.stopReason).toBe("api_error");
    expect(r.finalText).toContain("error");
    // Discriminating assertions: a mistranslated adapter that silently accepted
    // the broken JSON as `input: {}` would ALSO produce stopReason:"api_error"
    // and a finalText containing "error" (the loop's generic catch-all text
    // always contains that word) - one call later, once the mocked queue runs
    // dry. These three pin the SPECIFIC failure: the adapter's own throw,
    // caught before any tool ever dispatches, on the first and only call.
    expect(r.finalText).toContain("unparseable tool arguments");
    expect(r.toolCallsExecuted).toHaveLength(0);
    expect(oaCreate).toHaveBeenCalledTimes(1);
  });

  it("FORCED tool call returns a tool_use block with parseable input on both providers (the 9 one-shot prod sites depend on this)", async () => {
    // Client-level (not loop-level - forcing inside a loop would force every iteration).
    const fakeA = fakeAnthropic([anthropicToolUse("f1", "echo", { q: "forced" })]);
    const ra = await fakeA.messages.create({ model: "m", max_tokens: 100, messages: [{ role: "user", content: "x" }],
      tools: baseParams.tools as any, tool_choice: { type: "tool", name: "echo" } } as any);
    oaCreate.mockResolvedValueOnce(openaiToolCall("f1", "echo", '{"q":"forced"}'));
    const rb = await new OpenAICompatClient({ apiKey: "k" }).messages.create({ model: "m", max_tokens: 100,
      messages: [{ role: "user", content: "x" }], tools: baseParams.tools as any, tool_choice: { type: "tool", name: "echo" } } as any);
    for (const r of [ra, rb]) {
      const tu = r.content.find((b) => b.type === "tool_use");
      expect(tu).toMatchObject({ name: "echo", input: { q: "forced" } });
    }
    // Both fakes ignore their request params entirely (fakeAnthropic's create()
    // takes no args; oaCreate's result is a canned fixture) - so without this,
    // translateToolChoice could drop {type:"tool"} to undefined (optional
    // tool_choice) and the test would stay green off the fixture's own shape.
    // This asserts what was actually SENT, not just what the fixture returned.
    expect(oaCreate.mock.calls[0][0].tool_choice).toEqual({ type: "function", function: { name: "echo" } });
  });

  it("mid-call abort classifies as timeout on BOTH providers (eng-review 12A - openai abort errors carry no name)", async () => {
    // Hanging fakes that reject the way each real SDK does when the signal fires:
    const hangingAnthropic: ModelClient = { messages: { create: (_p, o) =>
      new Promise((_res, rej) => o?.signal?.addEventListener("abort", () =>
        rej(Object.assign(new Error("Request was aborted."), { name: "AbortError" })))) } };
    const a = await runToolLoop({ ...baseParams, client: hangingAnthropic,
      initialMessages: [{ role: "user", content: "x" }], perCallTimeoutMs: 50 });
    oaCreate.mockImplementationOnce((_p: unknown, o: any) =>
      new Promise((_res, rej) => o?.signal?.addEventListener("abort", () =>
        rej(new Error("Request was aborted.")))));   // openai shape: name stays "Error"
    const b = await runToolLoop({ ...baseParams, client: new OpenAICompatClient({ apiKey: "k" }),
      initialMessages: [{ role: "user", content: "x" }], perCallTimeoutMs: 50 });
    for (const r of [a, b]) {
      expect(r.timedOut).toBe(true);            // signal-state check makes this true for BOTH
      expect(r.stopReason).not.toBe("api_error");
    }
    expect(normalizeResult(b)).toEqual(normalizeResult(a));
  });
});
