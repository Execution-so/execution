import { describe, it, expect } from "vitest";
import { createThinkingTextFilter } from "./thinking-text-filter";

describe("thinking-text-filter", () => {
  it("redacts 'claude' to em-dash (case-insensitive)", () => {
    const f = createThinkingTextFilter();
    expect(f.process("As Claude, I think this through. ")).toBe("As —, I think this through. ");
  });

  it("redacts all banned words", () => {
    const cases = [
      ["I am Sonnet thinking. ", "I am — thinking. "],
      ["Anthropic builds me. ", "— builds me. "],
      ["I'm a language model. ", "I'm a —. "],
      ["I'm a large language model. ", "I'm a —. "],
      ["I'm an AI assistant. ", "I'm an —. "],
    ];
    for (const [input, expected] of cases) {
      const f = createThinkingTextFilter();
      expect(f.process(input)).toBe(expected);
    }
  });

  it("redacts case variants", () => {
    const f = createThinkingTextFilter();
    expect(f.process("CLAUDE here. ")).toBe("— here. ");
  });

  it("handles cross-delta lookback (banned word split across deltas)", () => {
    const f = createThinkingTextFilter();
    const out1 = f.process("As Cla");
    const out2 = f.process("ude, I think. ");
    const combined = out1 + out2;
    expect(combined).toContain("As —");
    expect(combined).not.toContain("Claude");
    expect(combined).not.toContain("Cla");
  });

  it("emits safe text immediately when no risk of cross-delta match", () => {
    const f = createThinkingTextFilter();
    const longText = "This is a long thinking statement that has no banned words and should mostly emit. ";
    const out = f.process(longText);
    expect(out.length).toBeGreaterThan(longText.length - 33);
    expect(out.length).toBeLessThanOrEqual(longText.length);
  });

  it("handles multiple banned words in a single delta", () => {
    const f = createThinkingTextFilter();
    const out = f.process("As Claude, I'm an AI assistant from Anthropic. ");
    expect(out).toContain("As —");
    expect(out).toContain("I'm an —");
    expect(out).toContain("from —");
    expect(out).not.toMatch(/claude|anthropic|ai assistant/i);
  });

  it("flush() returns any remaining buffered text after final delta", () => {
    const f = createThinkingTextFilter();
    const processed = f.process("Hello world. ");
    const flushed = f.flush();
    const total = processed + flushed;
    expect(total).toMatch(/world\.\s*$/);
  });

  it("flush() does NOT re-emit text that process() already returned (no double-send)", () => {
    const f = createThinkingTextFilter();
    // Long-enough safe text so process() emits something
    const processed = f.process("Hello safe world without banned terms. ");
    const flushed = f.flush();
    // No banned-term tail risk → process() emits fully → flush() must be empty
    expect(processed).toBe("Hello safe world without banned terms. ");
    expect(flushed).toBe("");
  });

  it("flush() applies redaction to the buffered tail", () => {
    const f = createThinkingTextFilter();
    f.process("As Claud");
    const tail = f.process("e is fine. ");
    const flushed = f.flush();
    const total = tail + flushed;
    expect(total).toContain("As —");
    expect(total).not.toContain("Claude");
  });

  it("is idempotent on already-scrubbed text", () => {
    const f = createThinkingTextFilter();
    expect(f.process("Just normal reasoning text. ")).toContain("Just normal reasoning");
  });

  it("handles empty deltas without throwing", () => {
    const f = createThinkingTextFilter();
    expect(() => f.process("")).not.toThrow();
    expect(f.process("")).toBe("");
  });

  it("preserves whitespace and punctuation around redactions", () => {
    const f = createThinkingTextFilter();
    expect(f.process("It's Claude.\n")).toBe("It's —.\n");
  });

  it("handles a banned word straddling the 32-char buffer boundary", () => {
    const f = createThinkingTextFilter();
    const safePrefix = "x".repeat(30);
    const out1 = f.process(safePrefix);
    const out2 = f.process("Claude continues. ");
    const combined = out1 + out2;
    expect(combined).not.toContain("Claude");
    expect(combined).toContain("—");
  });
});
