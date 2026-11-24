import { describe, it, expect, vi, beforeEach } from "vitest";

// T6: getModelClient() now does a discrete pooled read for the per-workspace
// BYOK key. This suite does not exercise BYOK, so return the neutral config
// (no policy, no workspace key) and let the factory use the env key.
vi.mock("../../ai/policy-store", () => ({
  readWorkspaceModelConfig: vi.fn(async () => ({ policy: null, byokProviderKey: null })),
  writeWorkspaceModelKey: vi.fn(async () => {}),
}));

vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(),
  getInvitationExpiry: vi.fn(),
}));

const mockCreate = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class FakeAnthropic {
    messages = { create: (args: unknown) => mockCreate(args) };
  },
}));

vi.mock("../../billing/token-tracker", () => ({
  trackSubAgentUsage: vi.fn(async () => {}),
}));

vi.mock("../../../db", () => ({
  db: {
    insert: () => ({
      values: () => ({ onConflictDoNothing: async () => {} }),
    }),
  },
}));

import { dispatchSynthesisVerifier } from "./synthesis-verifier";

describe("dispatchSynthesisVerifier", () => {
  beforeEach(() => { mockCreate.mockReset(); });

  it("happy path: returns parsed verdict", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{ type: "text", text: '{"grounded":true,"issues":[],"confidence":0.9}' }],
      usage: { input_tokens: 800, output_tokens: 100 },
    });
    const v = await dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    });
    expect(v).toMatchObject({ grounded: true, issues: [], confidence: 0.9 });
    expect(v.latency_ms).toBeGreaterThanOrEqual(0);
  });

  it("rate limit (429): throws", async () => {
    const err: Error & { status?: number } = new Error("429");
    err.status = 429;
    mockCreate.mockRejectedValueOnce(err);
    await expect(dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    })).rejects.toThrow(/429/);
  });

  it("malformed JSON verdict: throws", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{ type: "text", text: "not json" }],
      usage: { input_tokens: 800, output_tokens: 100 },
    });
    await expect(dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    })).rejects.toThrow(/parse|JSON/i);
  });

  // Ceiling calibration (2026-08-21): a response cut off by OUR max_tokens is a
  // tuning problem, not a bad model. The 2026-08-07 candidate qualification
  // scored 8 of these as "malformed JSON" on content that was correct.
  it("truncated verdict: names max_tokens, not malformed JSON", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{ type: "text", text: '{"grounded":false,"issues":[{"type":"ungrounded_cl' }],
      stop_reason: "max_tokens",
      usage: { input_tokens: 800, output_tokens: 4096 },
    });
    await expect(dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    })).rejects.toThrow(/truncated at max_tokens/);
  });

  it("asks for a ceiling above Haiku's shape (4096, matching the resolver)", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{ type: "text", text: '{"grounded":true,"issues":[],"confidence":0.9}' }],
      usage: { input_tokens: 500, output_tokens: 50 },
    });
    await dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    });
    expect((mockCreate.mock.calls[0][0] as { max_tokens: number }).max_tokens).toBe(4096);
  });

  it("verdict with issues: typed parse", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{
        type: "text",
        text: JSON.stringify({
          grounded: false,
          issues: [{ type: "unwarranted_bridge", claim: "sales dropped because bug", reason: "no causation" }],
          confidence: 0.7,
        }),
      }],
      usage: { input_tokens: 800, output_tokens: 150 },
    });
    const v = await dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    });
    expect(v.grounded).toBe(false);
    expect(v.issues[0].type).toBe("unwarranted_bridge");
  });

  // Live-test fix (2026-05-19): Haiku reliably wraps JSON in ```json ... ```
  // fences despite the system prompt's "no markdown fence" instruction.
  it("strips ```json``` code fences from Haiku response before parsing", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{
        type: "text",
        text: '```json\n{"grounded":false,"issues":[{"type":"ungrounded_claim","claim":"x","reason":"y"}],"confidence":0.4}\n```',
      }],
      usage: { input_tokens: 800, output_tokens: 100 },
    });
    const v = await dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    });
    expect(v.grounded).toBe(false);
    expect(v.issues[0].type).toBe("ungrounded_claim");
    expect(v.confidence).toBe(0.4);
  });

  it("uses AI_MODELS.haiku (alias, not date-suffixed)", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{ type: "text", text: '{"grounded":true,"issues":[],"confidence":0.9}' }],
      usage: { input_tokens: 500, output_tokens: 50 },
    });
    await dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "x", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
    });
    const arg = mockCreate.mock.calls[0][0] as { model: string };
    expect(arg.model).toMatch(/^claude-haiku/);
    expect(arg.model).not.toMatch(/-202\d-/);
  });

  // T0 spike regression (2026-05-18): when the summarizer collapses (e.g., every tool call
  // 404s, evidence map ends up empty), the verifier must fall back to the raw envelope so
  // it has something to validate against. Otherwise we'd ship a verdict with no grounding
  // signal. (Q2 case — every get_plan_details returned status:"not_found").
  it("uses rawEvidenceFallback when evidenceSummary collapses to <100 chars", async () => {
    mockCreate.mockResolvedValueOnce({
      content: [{ type: "text", text: '{"grounded":true,"issues":[],"confidence":0.8}' }],
      usage: { input_tokens: 700, output_tokens: 50 },
    });
    const rawBlob = JSON.stringify([
      { name: "get_plan_details", output: { status: "not_found", data: null } },
    ]);
    await dispatchSynthesisVerifier({
      userAsk: "x", evidenceSummary: "", draftSynthesis: "x",
      citations: [], parentMessageId: "msg-1", workspaceId: "ws-1", userId: "u-1",
      rawEvidenceFallback: rawBlob,
    });
    const arg = mockCreate.mock.calls[0][0] as { messages: Array<{ content: string }> };
    expect(arg.messages[0].content).toContain("not_found");
    expect(arg.messages[0].content).not.toMatch(/EVIDENCE:\s*\nPACE'S DRAFT/); // raw was substituted in
  });
});
