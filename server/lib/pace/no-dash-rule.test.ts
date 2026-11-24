import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { NO_DASH_RULE, stripDashes } from "./voice-contract";
import {
  STRATEGY_GENERATION_SYSTEM_PROMPT,
  STRATEGY_GENERATION_TOOL_NAME,
  parseStrategyGenerationToolResponse,
} from "./strategy-generation";

// The kit forbids em and en dashes in copy, but Pace's onboarding replies and
// the drafted objective text carried them (probe, 2026-09-06). The rule has to
// sit in every prompt that writes user-facing text during onboarding.
describe("Pace prompts carry the no-dash rule", () => {
  it("states the rule without using a dash itself", () => {
    expect(NO_DASH_RULE).toMatch(/em dash/i);
    expect(NO_DASH_RULE).not.toMatch(/[–—]/);
  });

  it("is in the strategy generation prompt", () => {
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toContain(NO_DASH_RULE);
  });

  it("is in the onboarding interview prompt in pulse.ts", () => {
    const src = readFileSync(join(__dirname, "..", "..", "routes", "pulse.ts"), "utf8");
    const start = src.indexOf("const ONBOARDING_SYSTEM_PROMPT");
    expect(start).toBeGreaterThan(-1);
    const onboarding = src.slice(start, src.indexOf("`;", start));
    expect(onboarding).toContain("${NO_DASH_RULE}");
  });
});

// The prompt rule is advice; Haiku still wrote two dashes in eight replies on
// the 2026-09-06 probe. The sanitizer is the guarantee.
describe("stripDashes", () => {
  it("turns a spoken dash into a comma and a numeric range dash into a hyphen", () => {
    expect(stripDashes("Love those goals — clear, measurable")).toBe("Love those goals, clear, measurable");
    expect(stripDashes("Reach 5–10 design partners")).toBe("Reach 5-10 design partners");
    expect(stripDashes("plain text")).toBe("plain text");
  });
});

describe("parseStrategyGenerationToolResponse", () => {
  it("strips dashes from every text field of the drafted strategy", () => {
    const message = {
      content: [{
        type: "tool_use", id: "t1", name: STRATEGY_GENERATION_TOOL_NAME,
        input: {
          objectives: [{
            title: "Win the habit war — become the weekly tool", description: "Design partners reach for it — every week",
            keyResults: [{ title: "Reach 20 partners — weekly active", baseline: "0", target: "20", unit: "count" }],
          }],
          focusArea: "Retention", insight: "Lead with retention — it compounds.",
        },
      }],
    } as unknown as Anthropic.Message;
    const out = parseStrategyGenerationToolResponse(message);
    expect(out).not.toBeNull();
    expect(JSON.stringify(out)).not.toMatch(/[–—]/);
    expect(out?.objectives[0].title).toBe("Win the habit war, become the weekly tool");
  });
});
