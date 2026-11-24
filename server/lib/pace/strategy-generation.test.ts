import { describe, it, expect } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import {
  STRATEGY_GENERATION_TOOL,
  STRATEGY_GENERATION_TOOL_NAME,
  parseStrategyGenerationToolResponse,
  validateGeneratedStrategy,
  formatPlanPeriodForPrompt,
  STRATEGY_GENERATION_SYSTEM_PROMPT,
  buildRetryPrompt,
  buildScopeFramingLine,
} from "./strategy-generation";
import type { StrategyGenerationOutput } from "./strategy-generation";

function makeToolMessage(input: unknown): Anthropic.Message {
  return {
    id: "msg_test",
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
      {
        type: "tool_use",
        id: "tu_1",
        name: STRATEGY_GENERATION_TOOL_NAME,
        input,
      },
    ],
  };
}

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

describe("STRATEGY_GENERATION_TOOL", () => {
  it("declares the canonical tool name", () => {
    expect(STRATEGY_GENERATION_TOOL.name).toBe(STRATEGY_GENERATION_TOOL_NAME);
    expect(STRATEGY_GENERATION_TOOL_NAME).toBe("submit_strategy_generation");
  });

  it("forbids plain-text replies in the description", () => {
    expect(STRATEGY_GENERATION_TOOL.description).toMatch(/never reply in plain text/i);
  });

  it("input_schema requires objectives + focusArea + insight — and NOT initiatives", () => {
    const schema = STRATEGY_GENERATION_TOOL.input_schema as {
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(schema.required).toContain("objectives");
    expect(schema.required).toContain("focusArea");
    expect(schema.required).toContain("insight");
    expect(schema.required).not.toContain("initiatives");
    expect(schema.properties.initiatives).toBeUndefined();
  });

  // protects=a first draft is 2 objectives with 3 key results each unless the answers call for
  // more, and the schema, the prompt and the retry messages tell the model the same thing.
  // fails_when=one of the three still asks for 3 to 5 objectives.
  it("the schema and the system prompt state one default: 2 objectives with 3 key results each", () => {
    const objectiveRule =
      "2 objectives by default, up to 4 only when the user's answers name more distinct outcomes than 2 objectives can hold";
    const keyResultRule = "3 key results per objective by default, never fewer than 2 or more than 4";
    const objectives = (STRATEGY_GENERATION_TOOL.input_schema as any).properties.objectives;

    expect(objectives.description).toContain(objectiveRule);
    expect(objectives.items.properties.keyResults.description).toContain(keyResultRule);
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toContain(`- ${objectiveRule}`);
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toContain(`- ${keyResultRule}`);
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toContain("Default to 2 objectives with 3 key results each");

    const everything = JSON.stringify(STRATEGY_GENERATION_TOOL) + STRATEGY_GENERATION_SYSTEM_PROMPT;
    expect(everything).not.toMatch(/3-5|2-5|sweet spot|use your judgment/i);
  });

  // protects=the model is never asked to type a baseline: it gives one the user stated, or names a
  // read, or leaves it out. fails_when=baseline is required again, or readKey is not offered.
  it("a Key Result needs no baseline, offers readKey, and the prompt says never to assume one", () => {
    const kr = (STRATEGY_GENERATION_TOOL.input_schema as any).properties.objectives.items.properties.keyResults.items;
    expect(kr.required).toEqual(["title", "target", "unit"]);
    expect(kr.properties.baseline).toMatchObject({ type: "string" });
    expect(kr.properties.baseline.description).toMatch(/only a number the user stated/i);
    expect(kr.properties.readKey).toMatchObject({ type: "string" });
    expect(kr.properties.readKey.description).toContain("Numbers read from connected tools");
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toContain("Never assume a baseline.");
  });
});

describe("parseStrategyGenerationToolResponse — happy path", () => {
  it("returns the parsed structure when input is well-formed (no initiatives key — the new shape)", () => {
    const message = makeToolMessage(VALID_INPUT);
    const parsed = parseStrategyGenerationToolResponse(message);
    expect(parsed).not.toBeNull();
    expect(parsed!.objectives).toHaveLength(2);
    expect(parsed!.objectives[0].keyResults).toHaveLength(2);
    expect(parsed!.focusArea).toBe("Revenue Growth");
    expect(parsed!.insight).toContain("wedge");
  });

  it("tolerates a stray initiatives key from the model — parsed result has no initiatives property", () => {
    const message = makeToolMessage({
      ...VALID_INPUT,
      initiatives: [{ title: "Stray", description: "d", linkedObjective: "Reach $5M ARR", startDate: "2026-07-01", endDate: "2026-09-01", sizeWeeks: 8 }],
    });
    const parsed = parseStrategyGenerationToolResponse(message);
    expect(parsed).not.toBeNull();
    // The parser returns a StrategyGenerationOutput which has no initiatives field.
    // This assertion fails if the parser simply casts the raw input (leaving stray props).
    expect((parsed as any).initiatives).toBeUndefined();
  });
});

describe("parseStrategyGenerationToolResponse — malformed inputs", () => {
  it("returns null when there's no tool_use block", () => {
    const message: Anthropic.Message = {
      id: "msg_x",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-6",
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
      content: [{ type: "text", text: "Hello" }],
    };
    expect(parseStrategyGenerationToolResponse(message)).toBeNull();
  });

  it("returns null when objectives is missing", () => {
    const message = makeToolMessage({ ...VALID_INPUT, objectives: undefined });
    expect(parseStrategyGenerationToolResponse(message)).toBeNull();
  });

  it("ACCEPTS a tool response with an empty initiatives array (inversion of the pre-4-step-frame guard)", () => {
    const message = makeToolMessage({ ...VALID_INPUT, initiatives: [] });
    expect(parseStrategyGenerationToolResponse(message)).not.toBeNull();
  });

  // protects=a Key Result reaches the lock with no baseline, or with the read it names.
  // fails_when=the parser still demands a baseline (the model is pushed to type one), or drops readKey.
  it("accepts a Key Result with no baseline, and keeps a readKey", () => {
    const message = makeToolMessage({
      ...VALID_INPUT,
      objectives: [
        { ...VALID_INPUT.objectives[0], keyResults: [{ title: "Triple WAU", target: "93", unit: "users", readKey: "wau" }] },
        { ...VALID_INPUT.objectives[1], keyResults: [{ title: "NPS", target: "50", unit: "points", baseline: null }] },
      ],
    });
    const parsed = parseStrategyGenerationToolResponse(message);
    expect(parsed).not.toBeNull();
    expect(parsed!.objectives[0].keyResults[0]).toMatchObject({ readKey: "wau" });
    expect(parsed!.objectives[0].keyResults[0].baseline).toBeUndefined();
  });

  it("returns null when a baseline or readKey is not a string", () => {
    for (const bad of [{ baseline: 300 }, { readKey: 7 }]) {
      const message = makeToolMessage({
        ...VALID_INPUT,
        objectives: [{ ...VALID_INPUT.objectives[0], keyResults: [{ title: "kr", target: "1", unit: "count", ...bad }] }],
      });
      expect(parseStrategyGenerationToolResponse(message)).toBeNull();
    }
  });

  it("returns null when a kr unit is not a recognized enum value", () => {
    const message = makeToolMessage({
      ...VALID_INPUT,
      objectives: [
        {
          ...VALID_INPUT.objectives[0],
          keyResults: [
            { title: "kr", baseline: "0", target: "1", unit: "ratio" },
          ],
        },
      ],
    });
    expect(parseStrategyGenerationToolResponse(message)).toBeNull();
  });

});

const planStart = new Date("2026-05-09");
const planEnd = new Date("2027-05-09");

const baseValid: StrategyGenerationOutput = {
  objectives: [
    {
      title: "Reach $5M ARR",
      description: "Grow revenue to $5M annual recurring",
      keyResults: [
        { title: "ARR by EOY", baseline: "1500000", target: "5000000", unit: "$" },
      ],
    },
    {
      title: "Make retention a moat",
      description: "Churn is the silent killer",
      keyResults: [
        { title: "Reduce logo churn", baseline: "8", target: "4", unit: "%" },
      ],
    },
  ],
  focusArea: "Revenue Growth",
  insight: "Founder-led GTM caps at this stage; sales hire is the wedge.",
};

describe("validateGeneratedStrategy — structural hard errors keep the retry alive", () => {
  it("returns ok=true for a 2-objective output, the default: no errors and no warning", () => {
    const result = validateGeneratedStrategy(baseValid);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("hard-errors on zero objectives", () => {
    const result = validateGeneratedStrategy({ ...baseValid, objectives: [] });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /zero objectives; generate 2 objectives by default, up to 4 only when/i.test(e))).toBe(true);
  });

  it("hard-errors on a lone objective (< 2)", () => {
    const result = validateGeneratedStrategy({ ...baseValid, objectives: [baseValid.objectives[0]] });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /only 1 objective.*generate 2 objectives by default, up to 4 only when/i.test(e))).toBe(true);
  });

  it("hard-errors on a KR-less objective (defense if the parse guard is ever relaxed)", () => {
    const result = validateGeneratedStrategy({
      ...baseValid,
      objectives: [
        baseValid.objectives[0],
        { title: "Empty Obj", description: "no measures", keyResults: [] },
      ],
    });
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => /no key results; generate 3 key results per objective by default, never fewer than 2 or more than 4/i.test(e)),
    ).toBe(true);
  });
});

describe("formatPlanPeriodForPrompt", () => {
  it("renders the plan period with today + end date inline", () => {
    const text = formatPlanPeriodForPrompt(planStart, planEnd);
    expect(text).toContain("2026-05-09");
    expect(text).toContain("2027-05-09");
    expect(text.toLowerCase()).toContain("plan period");
    expect(text.toLowerCase()).toContain("today");
  });

  // protects=the model is told how long the window it was given is.
  // fails_when=a three month plan is still described as twelve months.
  it("names the length of the window it was given: 12 months or 3", () => {
    expect(formatPlanPeriodForPrompt(planStart, planEnd)).toContain("(rolling 12 months from today)");
    const quarter = formatPlanPeriodForPrompt(new Date("2026-11-30T10:00:00Z"), new Date("2027-02-28T10:00:00Z"));
    expect(quarter).toContain("2026-11-30");
    expect(quarter).toContain("2027-02-28");
    expect(quarter).toContain("(rolling 3 months from today)");
    expect(quarter).not.toContain("12 months");
  });

  it("no longer includes initiative sequencing guidance (initiatives removed from onboarding)", () => {
    const text = formatPlanPeriodForPrompt(planStart, planEnd);
    expect(text).not.toMatch(/sizeWeeks/);
    expect(text).not.toMatch(/sequencing/i);
    expect(text).not.toMatch(/initiative/i);
  });
});

describe("STRATEGY_GENERATION_SYSTEM_PROMPT", () => {
  it("describes the role + outcome-orientation rules", () => {
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT.toLowerCase()).toContain("strategy");
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toMatch(/objective|key result/i);
  });

  it("has no Initiatives best-practices block", () => {
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).not.toContain("**Initiatives:**");
  });

  it("forbids plain-text replies", () => {
    expect(STRATEGY_GENERATION_SYSTEM_PROMPT).toMatch(/never reply in plain text|MUST.*tool/i);
  });
});

describe("buildRetryPrompt", () => {
  it("incorporates each validation error verbatim", () => {
    const errors = validateGeneratedStrategy({
      ...baseValid,
      objectives: [{ title: "Scale revenue", description: "", keyResults: [] }],
    }).errors;
    expect(errors).toHaveLength(2);
    const text = buildRetryPrompt(errors);
    expect(text).toContain(errors[0]);
    expect(text).toContain(errors[1]);
    expect(text.toLowerCase()).toContain("fix");
  });
});

describe("objective count soft-warn (2 by default, up to 4)", () => {
  it("validateGeneratedStrategy passes with exactly 3 objectives", async () => {
    const out = validateGeneratedStrategy({
      objectives: [
        makeValidObjective("O1"),
        makeValidObjective("O2"),
        makeValidObjective("O3"),
      ],
      focusArea: "Growth",
      insight: "test",
    });
    expect(out.ok).toBe(true);
  });

  it("validateGeneratedStrategy passes with exactly 4 objectives, the most it expects, with no warning", async () => {
    const out = validateGeneratedStrategy({
      objectives: Array.from({ length: 4 }, (_, i) => makeValidObjective(`O${i + 1}`)),
      focusArea: "Growth",
      insight: "test",
    });
    expect(out.ok).toBe(true);
    expect(out.warnings).toEqual([]);
  });

  it("validateGeneratedStrategy emits a warning (not rejection) above 4", async () => {
    const out5 = validateGeneratedStrategy({
      objectives: Array.from({ length: 5 }, (_, i) => makeValidObjective(`O${i + 1}`)),
      focusArea: "Growth",
      insight: "test",
    });
    expect(out5.ok).toBe(true);
    expect(out5.warnings).toEqual([
      "objective count 5 is outside 2 to 4 (2 objectives by default, up to 4 only when the user's answers name more distinct outcomes than 2 objectives can hold)",
    ]);
  });
});

describe("buildScopeFramingLine", () => {
  it("returns team-altitude framing for team scope", () => {
    const line = buildScopeFramingLine({ okrScope: "team", teamName: "Product", userRole: "Director of Product" } as any);
    expect(line).toMatch(/team-level/i);
    expect(line).toMatch(/Product/);
    expect(line).toMatch(/Director of Product/);
  });
  it("returns company-altitude framing for company scope", () => {
    const line = buildScopeFramingLine({ okrScope: "company", teamName: null, userRole: "CEO" } as any);
    expect(line).toMatch(/company-level|company-wide/i);
  });
  it("returns empty string when scope is unknown", () => {
    expect(buildScopeFramingLine({ okrScope: null, teamName: null, userRole: null } as any)).toBe("");
  });
  it("degradation invariant: whitespace-only teamName degrades to empty string (company framing not triggered)", () => {
    // team scope + whitespace-only teamName → no team name available → returns ""
    const line = buildScopeFramingLine({ okrScope: "team", teamName: "   ", userRole: null } as any);
    expect(line).toBe("");
  });
  it("clamps a 500-char teamName to 80 chars in the heading", () => {
    const longName = "A".repeat(500);
    const line = buildScopeFramingLine({ okrScope: "team", teamName: longName, userRole: null } as any);
    // The clamped name appears between quotes in the heading
    const match = line.match(/"([^"]+)" team/);
    expect(match).not.toBeNull();
    expect(match![1].length).toBeLessThanOrEqual(80);
  });
  it("clamps a 500-char userRole to 80 chars", () => {
    const longRole = "B".repeat(500);
    const line = buildScopeFramingLine({ okrScope: "company", teamName: null, userRole: longRole } as any);
    // role appears after "The user is a "
    const roleMatch = line.match(/The user is a ([^.]+)\./);
    expect(roleMatch).not.toBeNull();
    expect(roleMatch![1].length).toBeLessThanOrEqual(80);
  });
});

// Helper used by the new tests above. If the file already has a similar
// helper, reuse it instead of redefining.
function makeValidObjective(title: string) {
  return {
    title,
    description: `desc for ${title}`,
    keyResults: [
      { title: `${title}-KR1`, description: "", target: "100", baseline: "0", unit: "%" as const },
    ],
  };
}
