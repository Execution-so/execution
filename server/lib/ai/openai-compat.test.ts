import { describe, it, expect, vi, beforeEach } from "vitest";

const createMock = vi.fn();
vi.mock("openai", () => ({
  default: class FakeOpenAI {
    chat = { completions: { create: (params: unknown, opts?: unknown) => createMock(params, opts) } };
    constructor(public opts: unknown) {}
  },
}));

import { OpenAICompatClient } from "./openai-compat";

function okText(text: string) {
  return {
    id: "cmpl-1", model: "test-model",
    choices: [{ message: { role: "assistant", content: text, tool_calls: undefined }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}

beforeEach(() => { createMock.mockReset(); });

const client = new OpenAICompatClient({ apiKey: "sk-x", baseUrl: "http://vllm:8000/v1" });

describe("request translation", () => {
  it("system blocks flatten, cache_control stripped from tools, tool_choice forced maps", async () => {
    createMock.mockResolvedValueOnce(okText("hi"));
    await client.messages.create({
      model: "m", max_tokens: 100,
      system: [{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } } as any],
      messages: [{ role: "user", content: "hello" }],
      tools: [{ name: "t1", description: "d", input_schema: { type: "object", properties: {} }, cache_control: { type: "ephemeral" } } as any],
      tool_choice: { type: "tool", name: "t1" },
    });
    const sent = createMock.mock.calls[0][0];
    expect(sent.messages[0]).toEqual({ role: "system", content: "SYS" });
    expect(sent.messages[1]).toEqual({ role: "user", content: "hello" });
    expect(sent.tools[0]).toEqual({ type: "function", function: { name: "t1", description: "d", parameters: { type: "object", properties: {} } } });
    expect(sent.tool_choice).toEqual({ type: "function", function: { name: "t1" } });
    expect(sent.max_completion_tokens).toBe(100); // eng-review 1A: current param name
    expect(sent.max_tokens).toBeUndefined();
  });

  it("tool_choice {type:auto} -> 'auto', {type:any} -> 'required', {type:none} -> 'none'", async () => {
    createMock.mockResolvedValueOnce(okText("a"));
    await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }], tool_choice: { type: "auto" } });
    expect(createMock.mock.calls[0][0].tool_choice).toBe("auto");

    createMock.mockResolvedValueOnce(okText("b"));
    await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }], tool_choice: { type: "any" } });
    expect(createMock.mock.calls[1][0].tool_choice).toBe("required");

    createMock.mockResolvedValueOnce(okText("c"));
    await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }], tool_choice: { type: "none" } });
    expect(createMock.mock.calls[2][0].tool_choice).toBe("none");
  });

  it("legacyMaxTokens flag sends the old field for pre-deprecation servers", async () => {
    createMock.mockResolvedValueOnce(okText("hi"));
    const legacy = new OpenAICompatClient({ apiKey: "k", legacyMaxTokens: true });
    await legacy.messages.create({ model: "m", max_tokens: 50, messages: [{ role: "user", content: "x" }] });
    const sent = createMock.mock.calls[0][0];
    expect(sent.max_tokens).toBe(50);
    expect(sent.max_completion_tokens).toBeUndefined();
  });

  it("assistant tool_use → tool_calls; user tool_result → role:tool messages (tool msgs before user text)", async () => {
    createMock.mockResolvedValueOnce(okText("done"));
    await client.messages.create({
      model: "m", max_tokens: 100, system: "s",
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: [
          { type: "text", text: "calling" },
          { type: "tool_use", id: "tu_1", name: "t1", input: { q: "x" } },
        ] as any },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "tu_1", content: '{"ok":true}' },
          { type: "text", text: "and also…" },
        ] as any },
      ],
    });
    const msgs = createMock.mock.calls[0][0].messages;
    expect(msgs[2]).toMatchObject({
      role: "assistant", content: "calling",
      tool_calls: [{ id: "tu_1", type: "function", function: { name: "t1", arguments: '{"q":"x"}' } }],
    });
    expect(msgs[3]).toEqual({ role: "tool", tool_call_id: "tu_1", content: '{"ok":true}' });
    expect(msgs[4]).toEqual({ role: "user", content: "and also…" });
  });

  it("is_error tool_result is marked in content", async () => {
    createMock.mockResolvedValueOnce(okText("k"));
    await client.messages.create({
      model: "m", max_tokens: 10,
      messages: [
        { role: "assistant", content: [{ type: "tool_use", id: "tu_2", name: "t", input: {} }] as any },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_2", content: '{"error":"boom"}', is_error: true }] as any },
      ],
    });
    const toolMsg = createMock.mock.calls[0][0].messages.find((m: any) => m.role === "tool");
    expect(toolMsg.content).toBe('[tool_error] {"error":"boom"}');
  });
});

describe("response translation", () => {
  it("tool_calls → tool_use blocks + stop_reason tool_use; usage mapped", async () => {
    createMock.mockResolvedValueOnce({
      id: "c2", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_9", type: "function", function: { name: "t1", arguments: '{"a":1}' } }] },
        finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 7, completion_tokens: 3 },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("tool_use");
    expect(res.content).toEqual([{ type: "tool_use", id: "call_9", name: "t1", input: { a: 1 } }]);
    expect(res.usage).toMatchObject({ input_tokens: 7, output_tokens: 3 });
  });

  it("finish_reason length → max_tokens (truncation honesty preserved)", async () => {
    const r = okText("partial…"); (r.choices[0] as any).finish_reason = "length";
    createMock.mockResolvedValueOnce(r);
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("max_tokens");
  });

  it("finish_reason content_filter → refusal", async () => {
    const r = okText("blocked"); (r.choices[0] as any).finish_reason = "content_filter";
    createMock.mockResolvedValueOnce(r);
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("refusal");
  });

  it("finish_reason 'stop' with a populated tool_calls array still maps to tool_use (payload wins over label)", async () => {
    createMock.mockResolvedValueOnce({
      id: "c6", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_1", type: "function", function: { name: "t1", arguments: "{}" } }] },
        finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("tool_use");
  });

  it("unrecognized finish_reason defaults to end_turn and warns (silent-degradation guard)", async () => {
    const r = okText("y"); (r.choices[0] as any).finish_reason = "function_call";
    createMock.mockResolvedValueOnce(r);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("end_turn");
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("unrecognized finish_reason"));
    warnSpy.mockRestore();
  });

  it("finish_reason 'length' with a populated tool_calls array still maps to max_tokens (integrity outranks payload)", async () => {
    createMock.mockResolvedValueOnce({
      id: "c7", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_2", type: "function", function: { name: "t1", arguments: "{}" } }] },
        finish_reason: "length" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("max_tokens");
  });

  // The test above passes valid `{}` arguments, so it never exercised the case
  // truncation actually produces: a tool call cut mid-JSON. That path threw an
  // opaque "unparseable tool arguments" and the max_tokens signal the comment
  // promises was unreachable.
  it("finish_reason 'length' with HALF-WRITTEN tool arguments: drops the partial call, still reports max_tokens", async () => {
    createMock.mockResolvedValueOnce({
      id: "c7b", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_2b", type: "function", function: { name: "t1", arguments: '{"objectives":[{"title":"Cut chu' } }] },
        finish_reason: "length" }],
      usage: { prompt_tokens: 1, completion_tokens: 4096 },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("max_tokens");
    expect(res.content.filter((b) => b.type === "tool_use")).toHaveLength(0);
  });

  it("unparseable tool arguments WITHOUT truncation: throws, and carries the payload for diagnosis", async () => {
    createMock.mockResolvedValueOnce({
      id: "c7c", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_2c", type: "function", function: { name: "t1", arguments: "I'll call the tool now!" } }] },
        finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 1, completion_tokens: 9 },
    });
    await expect(
      client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] }),
    ).rejects.toThrow(/finish_reason=tool_calls.*I'll call the tool now!/s);
  });

  it("finish_reason 'content_filter' with a populated tool_calls array still maps to refusal (integrity outranks payload)", async () => {
    createMock.mockResolvedValueOnce({
      id: "c8", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_3", type: "function", function: { name: "t1", arguments: "{}" } }] },
        finish_reason: "content_filter" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("refusal");
  });

  it("unrecognized finish_reason alongside tool_calls still trusts tool_calls, but warns", async () => {
    createMock.mockResolvedValueOnce({
      id: "c9", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "call_4", type: "function", function: { name: "t1", arguments: "{}" } }] },
        finish_reason: "function_call" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.stop_reason).toBe("tool_use");
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("unrecognized finish_reason"));
    warnSpy.mockRestore();
  });

  it("junk tool arguments throw (loop converts to graceful api_error)", async () => {
    createMock.mockResolvedValueOnce({
      id: "c3", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "c", type: "function", function: { name: "t", arguments: "{not json" } }] },
        finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    await expect(
      client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] }),
    ).rejects.toThrow(/unparseable tool arguments/);
  });

  it("fenced-JSON arguments are tolerated (open-model quirk)", async () => {
    createMock.mockResolvedValueOnce({
      id: "c4", model: "m",
      choices: [{ message: { role: "assistant", content: null,
        tool_calls: [{ id: "c", type: "function", function: { name: "t", arguments: "```json\n{\"a\":1}\n```" } }] },
        finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect((res.content[0] as any).input).toEqual({ a: 1 });
  });

  it("abort signal is forwarded", async () => {
    createMock.mockResolvedValueOnce(okText("y"));
    const ac = new AbortController();
    await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] }, { signal: ac.signal });
    expect(createMock.mock.calls[0][1]).toMatchObject({ signal: ac.signal });
  });

  it("no choices throws; missing usage maps to zeros WITH a console.warn (silent under-billing guard)", async () => {
    createMock.mockResolvedValueOnce({ id: "c5", model: "m", choices: [] });
    await expect(client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] }))
      .rejects.toThrow(/no choices/);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = okText("y"); delete (r as any).usage;
    createMock.mockResolvedValueOnce(r);
    const res = await client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(res.usage).toMatchObject({ input_tokens: 0, output_tokens: 0 });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("no usage"));
    warnSpy.mockRestore();
  });
});

// Per-role reasoning knob (backlog "Blocking", found 2026-08-24): reasoning-by-
// default models (deepseek-v4-flash on OpenRouter) spend the SHARED
// max_completion_tokens budget on hidden thinking and can return empty content
// at the cap. The adapter must be able to switch reasoning off (interface role)
// or pin an effort (engine role), and must say "reasoning burn" when it sees it.
describe("reasoning knob", () => {
  const msg = (text = "x") => [{ role: "user" as const, content: text }];

  it("reasoning:'off' sends OpenRouter's reasoning:{enabled:false}", async () => {
    createMock.mockResolvedValueOnce(okText("hi"));
    const c = new OpenAICompatClient({ apiKey: "k", reasoning: "off" });
    await c.messages.create({ model: "m", max_tokens: 10, messages: msg() });
    expect(createMock.mock.calls[0][0].reasoning).toEqual({ enabled: false });
  });

  it("an effort level sends reasoning:{effort}", async () => {
    createMock.mockResolvedValueOnce(okText("hi"));
    const c = new OpenAICompatClient({ apiKey: "k", reasoning: "low" });
    await c.messages.create({ model: "m", max_tokens: 10, messages: msg() });
    expect(createMock.mock.calls[0][0].reasoning).toEqual({ effort: "low" });
  });

  it("unset sends NO reasoning key - today's request bytes for servers that reject unknown params", async () => {
    createMock.mockResolvedValueOnce(okText("hi"));
    await client.messages.create({ model: "m", max_tokens: 10, messages: msg() });
    expect("reasoning" in createMock.mock.calls[0][0]).toBe(false);
  });

  it("truncated + EMPTY content + reasoning_tokens>0 warns 'reasoning burn' naming the count (run 5 Case 3 class)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    createMock.mockResolvedValueOnce({
      id: "c9", model: "m",
      choices: [{ message: { role: "assistant", content: "", tool_calls: undefined }, finish_reason: "length" }],
      usage: { prompt_tokens: 10, completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 4096 } },
    });
    const res = await client.messages.create({ model: "m", max_tokens: 4096, messages: msg() });
    expect(res.stop_reason).toBe("max_tokens");
    expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/reasoning burn.*reasoning_tokens=4096/));
    warnSpy.mockRestore();
  });

  it("truncated WITH visible content does not warn about reasoning burn - that is a plain ceiling", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    createMock.mockResolvedValueOnce({
      id: "c10", model: "m",
      choices: [{ message: { role: "assistant", content: "partial answer", tool_calls: undefined }, finish_reason: "length" }],
      usage: { prompt_tokens: 10, completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 500 } },
    });
    await client.messages.create({ model: "m", max_tokens: 4096, messages: msg() });
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining("reasoning burn"));
    warnSpy.mockRestore();
  });
});
