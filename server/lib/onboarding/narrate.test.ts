import { describe, it, expect, vi } from "vitest";
import { substituteAndValidate, narrateCards } from "./narrate";
import type { CandidateSignal } from "./detectors/types";

// ─── substituteAndValidate unit tests ─────────────────────────────────────

describe("substituteAndValidate", () => {
  it("substitutes locked facts into slots (value-only — prose supplies the noun)", () => {
    const out = substituteAndValidate(
      "{{count}} in-flight issues have no owner",
      [{ label: "count", value: 23, unit: "issues" }],
      "23 issues unowned",
    );
    expect(out).toBe("23 in-flight issues have no owner");
  });

  it("REJECTS prose that contains a model-typed number not in a slot (fabrication guard)", () => {
    const out = substituteAndValidate(
      "{{count}} issues across 7 teams",
      [{ label: "count", value: 23, unit: "issues" }],
      "FALLBACK: 23 issues unowned",
    );
    expect(out).toBe("FALLBACK: 23 issues unowned"); // stray "7" → deterministic fallback
  });

  it("rejects number-words too", () => {
    expect(
      substituteAndValidate(
        "{{count}} issues, seven unowned",
        [{ label: "count", value: 23, unit: "issues" }],
        "FB",
      ),
    ).toBe("FB");
  });

  it("rejects 'zero' as a number-word (extended guard)", () => {
    expect(
      substituteAndValidate(
        "{{count}} issues, zero blockers",
        [{ label: "count", value: 23, unit: "issues" }],
        "FB",
      ),
    ).toBe("FB");
  });

  it("rejects 'dozen' as a number-word (extended guard)", () => {
    expect(
      substituteAndValidate(
        "a dozen open items remain",
        [],
        "FB",
      ),
    ).toBe("FB");
  });

  it("rejects an unfilled slot (label with no matching fact)", () => {
    expect(
      substituteAndValidate(
        "{{count}} of {{denominator}} unowned",
        [{ label: "count", value: 23, unit: "issues" }],
        "FB",
      ),
    ).toBe("FB");
  });

  it("formats usd with $ and percent with % from the locked fact", () => {
    expect(
      substituteAndValidate(
        "MRR is {{current}}",
        [{ label: "current", value: 42000, unit: "usd" }],
        "FB",
      ),
    ).toBe("MRR is $42,000");

    expect(
      substituteAndValidate(
        "at {{pct}} of target",
        [{ label: "pct", value: 4, unit: "percent" }],
        "FB",
      ),
    ).toBe("at 4% of target");
  });
});

// ─── narrateCards tests ────────────────────────────────────────────────────

const SAMPLE_CANDIDATE: CandidateSignal = {
  detector: "unownedWork",
  type: "drift",
  sources: ["linear"],
  facts: [{ label: "count", value: 23, unit: "issues" }],
  computedClaim: "23 issues unowned",
  confidence: 0.9,
  severity: 0.8,
};

describe("narrateCards", () => {
  it("substitutes locked slots correctly — returns locked type from candidate, not model", async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      stop_reason: "tool_use",
      usage: { input_tokens: 100, completionTokens: 50, output_tokens: 50 },
      content: [
        {
          type: "tool_use",
          name: "narrate_cards",
          input: {
            cards: [
              {
                detector: "unownedWork",
                type: "signal", // model tries to change the type — must be overridden
                sourceLabel: "Linear",
                slotProse: "{{count}} in-flight issues have no owner",
              },
            ],
          },
        },
      ],
    });

    const result = await narrateCards([SAMPLE_CANDIDATE], {
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(result.cards).toHaveLength(1);
    // prose gets the locked value substituted
    expect(result.cards[0].prose).toBe("23 in-flight issues have no owner");
    // type is from candidate (locked), not model
    expect(result.cards[0].type).toBe("drift");
    expect(result.cards[0].detector).toBe("unownedWork");
    expect(result.usage.promptTokens).toBe(100);
    expect(result.usage.completionTokens).toBe(50);
  });

  it("falls back to computedClaim when slotProse contains a stray typed number", async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      stop_reason: "tool_use",
      usage: { input_tokens: 80, output_tokens: 40 },
      content: [
        {
          type: "tool_use",
          name: "narrate_cards",
          input: {
            cards: [
              {
                detector: "unownedWork",
                type: "drift",
                sourceLabel: "Linear",
                slotProse: "{{count}} issues across 7 teams", // stray 7
              },
            ],
          },
        },
      ],
    });

    const result = await narrateCards([SAMPLE_CANDIDATE], {
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(result.cards[0].prose).toBe("23 issues unowned"); // computedClaim fallback
  });

  it("honest-floor: no model call when candidates is empty, returns one deterministic card", async () => {
    const mockCreate = vi.fn();

    const result = await narrateCards([], {
      readSummary: { dataPoints: 42, toolCount: 3 },
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].prose).toBeTruthy();
    expect(result.cards[0].prose).not.toContain("{{");
    expect(result.usage.promptTokens).toBe(0);
    expect(result.usage.completionTokens).toBe(0);
  });

  it("honest-floor: no model call and generic message when candidates empty and no readSummary", async () => {
    const mockCreate = vi.fn();

    const result = await narrateCards([], {
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].prose).toBeTruthy();
    expect(result.usage.promptTokens).toBe(0);
    expect(result.usage.completionTokens).toBe(0);
  });

  it("index-based matching: two candidates sharing the same detector name get distinct facts (no cross-contamination)", async () => {
    // Two staleHighActivity candidates for different project groups.
    // Group A: activeCount 8, Group B: activeCount 12.
    // Without the index fix, find()-by-detector always returns candidate[0]
    // (activeCount 8) for BOTH cards → card 1 would wrongly show "8" instead of "12".
    const candidateA: CandidateSignal = {
      detector: "staleHighActivity",
      type: "drift",
      sources: ["linear"],
      facts: [{ label: "activeCount", value: 8, unit: "items" }],
      computedClaim: "Group A: 8 active items stale",
      confidence: 0.9,
      severity: 0.7,
    };
    const candidateB: CandidateSignal = {
      detector: "staleHighActivity",
      type: "drift",
      sources: ["linear"],
      facts: [{ label: "activeCount", value: 12, unit: "items" }],
      computedClaim: "Group B: 12 active items stale",
      confidence: 0.85,
      severity: 0.65,
    };

    const mockCreate = vi.fn().mockResolvedValue({
      stop_reason: "tool_use",
      usage: { input_tokens: 120, output_tokens: 60 },
      content: [
        {
          type: "tool_use",
          name: "narrate_cards",
          input: {
            cards: [
              {
                index: 0,
                detector: "staleHighActivity",
                type: "drift",
                sourceLabel: "Linear",
                slotProse: "{{activeCount}} items in Group A have gone stale",
              },
              {
                index: 1,
                detector: "staleHighActivity",
                type: "drift",
                sourceLabel: "Linear",
                slotProse: "{{activeCount}} items in Group B are overdue for an update",
              },
            ],
          },
        },
      ],
    });

    const result = await narrateCards([candidateA, candidateB], {
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(result.cards).toHaveLength(2);
    // Card 0 must use Group A's activeCount (8)
    expect(result.cards[0].prose).toBe("8 items in Group A have gone stale");
    // Card 1 must use Group B's activeCount (12) — not 8
    expect(result.cards[1].prose).toBe("12 items in Group B are overdue for an update");
  });

  it("sourceLabel is locked from the candidate — model-injected label with stray number is ignored", async () => {
    // The model returns a sourceLabel containing a stray number ("Linear (5 repos)").
    // The server must derive sourceLabel from candidate.sources[0], NOT from the model.
    const candidateWithLinear: CandidateSignal = {
      detector: "unownedWork",
      type: "drift",
      sources: ["linear"],
      facts: [{ label: "count", value: 7, unit: "issues" }],
      computedClaim: "7 issues unowned",
      confidence: 0.9,
      severity: 0.8,
    };

    const mockCreate = vi.fn().mockResolvedValue({
      stop_reason: "tool_use",
      usage: { input_tokens: 100, output_tokens: 50 },
      content: [
        {
          type: "tool_use",
          name: "narrate_cards",
          input: {
            cards: [
              {
                index: 0,
                detector: "unownedWork",
                type: "drift",
                sourceLabel: "Linear (5 repos)", // model injects a stray number — must be IGNORED
                slotProse: "{{count}} in-flight issues have no owner",
              },
            ],
          },
        },
      ],
    });

    const result = await narrateCards([candidateWithLinear], {
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(result.cards).toHaveLength(1);
    // sourceLabel must come from candidate.sources[0], not from the model's injected value
    expect(result.cards[0].sourceLabel).toBe("linear"); // locked from candidate.sources[0]
    expect(result.cards[0].sourceLabel).not.toContain("5"); // stray number must not appear
    expect(result.cards[0].prose).toBe("7 in-flight issues have no owner");
  });

  it("gracefully falls back when stop_reason is max_tokens", async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      stop_reason: "max_tokens",
      usage: { input_tokens: 200, output_tokens: 4096 },
      content: [
        {
          type: "tool_use",
          name: "narrate_cards",
          input: {
            cards: [
              {
                detector: "unownedWork",
                type: "drift",
                sourceLabel: "Linear",
                slotProse: "{{count}} in-flight issues have no owner",
              },
            ],
          },
        },
      ],
    });

    // Should not throw — falls back to computedClaim for truncated response
    const result = await narrateCards([SAMPLE_CANDIDATE], {
      deps: { anthropic: { messages: { create: mockCreate } } as never },
    });

    expect(result.cards).toHaveLength(1);
    // When stop_reason is max_tokens, fallback to computedClaim
    expect(result.cards[0].prose).toBe("23 issues unowned");
    expect(result.usage.promptTokens).toBe(200);
    expect(result.usage.completionTokens).toBe(4096);
  });
});
