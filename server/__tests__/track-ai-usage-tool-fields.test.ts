import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.hoisted ensures these spies exist before vi.mock factory runs (vi.mock is hoisted).
const { insertValuesSpy, insertFn, selectChain } = vi.hoisted(() => {
  const insertValuesSpy = vi.fn().mockResolvedValue(undefined);
  const insertFn = vi.fn((_table: unknown) => ({ values: insertValuesSpy }));
  const selectChain = {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([]),
      }),
    }),
  };
  return { insertValuesSpy, insertFn, selectChain };
});

vi.mock("./db", () => ({
  db: {
    insert: insertFn,
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{}]),
      }),
    }),
    select: vi.fn(() => selectChain),
  },
  pool: {},
  checkDatabaseConnection: vi.fn().mockResolvedValue(false),
}));

import { trackAIUsage } from "../storage";

describe("trackAIUsage — iterations + tool_calls plumbing (D4)", () => {
  beforeEach(() => {
    insertValuesSpy.mockClear();
    insertFn.mockClear();
    insertFn.mockImplementation((_table: unknown) => ({ values: insertValuesSpy }));
  });

  it("forwards iterations and toolCalls to the aiRequestLogs insert", async () => {
    const toolCalls = [{ name: "create_okr", input: {}, output: { ok: true }, durationMs: 42 }];
    await trackAIUsage({
      workspaceId: "ws_1",
      userId: "u_1",
      model: "engine",
      modelId: "claude-sonnet-4-6",
      requestType: "chat",
      promptTokens: 100,
      completionTokens: 50,
      iterations: 3,
      toolCalls,
    });

    // First insert call is for aiRequestLogs
    expect(insertValuesSpy).toHaveBeenCalled();
    const firstInsertArgs = insertValuesSpy.mock.calls[0][0];
    expect(firstInsertArgs.iterations).toBe(3);
    expect(firstInsertArgs.toolCalls).toEqual(toolCalls);
    // Pivot T5: engine role weights 5x (150 raw x5 = 750), modelId recorded.
    expect(firstInsertArgs.weightedTokens).toBe(750);
    expect(firstInsertArgs.modelId).toBe("claude-sonnet-4-6");
  });

  it("inserts null for iterations + toolCalls when omitted (legacy path)", async () => {
    await trackAIUsage({
      workspaceId: "ws_1",
      userId: "u_1",
      model: "interface",
      requestType: "onboarding",
      promptTokens: 50,
      completionTokens: 25,
    });

    const firstInsertArgs = insertValuesSpy.mock.calls[0][0];
    expect(firstInsertArgs.iterations).toBeNull();
    expect(firstInsertArgs.toolCalls).toBeNull();
  });
});
