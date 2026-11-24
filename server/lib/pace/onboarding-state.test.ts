import { describe, it, expect } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import {
  emptyOnboardingState,
  isStateComplete,
  formatStateForPrompt,
  getPriorOnboardingState,
  parseOnboardingToolResponse,
  ONBOARDING_TOOL_NAME,
  ONBOARDING_TOOL,
  type OnboardingExtractedState,
} from "./onboarding-state";

function makeToolMessage(input: unknown): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    stop_reason: "tool_use",
    stop_sequence: null,
    usage: {
      input_tokens: 200,
      output_tokens: 50,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
    content: [
      {
        type: "tool_use",
        id: "tu_1",
        name: ONBOARDING_TOOL_NAME,
        input: input as Record<string, unknown>,
      },
    ],
  } as Anthropic.Message;
}

describe("isStateComplete", () => {
  it("returns false for empty state", () => {
    expect(isStateComplete(emptyOnboardingState())).toBe(false);
  });

  it("returns true only when every field is filled", () => {
    const full: OnboardingExtractedState = {
      companyDescription: "B2B SaaS for OKRs",
      userRole: "CEO",
      okrScope: "company",
      teamName: null,
      headcount: 25,
      stage: "Growth",
      annualGoals: ["grow ARR 2x"],
      challenges: ["churn"],
      teamStructure: "engineering, product, design",
      cadence: "quarterly with bi-weekly check-ins",
    };
    expect(isStateComplete(full)).toBe(true);
  });

  it("treats empty arrays as not answered (Q4/Q5 must be substantive)", () => {
    const partial: OnboardingExtractedState = {
      companyDescription: "x",
      headcount: 1,
      stage: "Startup",
      annualGoals: [],
      challenges: [],
      teamStructure: "x",
      cadence: "x",
    };
    expect(isStateComplete(partial)).toBe(false);
  });
});

describe("formatStateForPrompt", () => {
  it("renders ❌ for null fields and ✅ for filled fields", () => {
    const state: OnboardingExtractedState = {
      ...emptyOnboardingState(),
      companyDescription: "B2B SaaS for OKRs",
      headcount: 25,
    };
    const output = formatStateForPrompt(state);
    expect(output).toContain("Q1");
    expect(output).toContain("✅ B2B SaaS for OKRs");
    expect(output).toContain("Q2");
    expect(output).toContain("✅ 25");
    expect(output).toContain("Q3");
    expect(output).toContain("❌ NOT ANSWERED");
  });

  it("formats arrays by joining with commas", () => {
    const state: OnboardingExtractedState = {
      ...emptyOnboardingState(),
      annualGoals: ["grow ARR 2x", "reduce churn"],
    };
    expect(formatStateForPrompt(state)).toContain("✅ grow ARR 2x, reduce churn");
  });

  it("team scope + null teamName renders a ❌ teamName row after okrScope", () => {
    const state: OnboardingExtractedState = {
      ...emptyOnboardingState(),
      okrScope: "team",
      teamName: null,
    };
    const output = formatStateForPrompt(state);
    expect(output).toContain("Team name");
    expect(output).toContain("❌ NOT ANSWERED");
    // teamName row must appear right after the okrScope row
    const okrScopeIdx = output.indexOf("OKR scope");
    const teamNameIdx = output.indexOf("Team name");
    expect(teamNameIdx).toBeGreaterThan(okrScopeIdx);
  });

  it("team scope + filled teamName renders a ✅ teamName row", () => {
    const state: OnboardingExtractedState = {
      ...emptyOnboardingState(),
      okrScope: "team",
      teamName: "Product",
    };
    const output = formatStateForPrompt(state);
    expect(output).toContain("Team name");
    expect(output).toContain("✅ Product");
  });

  it("company scope renders NO teamName row", () => {
    const state: OnboardingExtractedState = {
      ...emptyOnboardingState(),
      okrScope: "company",
      teamName: null,
    };
    const output = formatStateForPrompt(state);
    expect(output).not.toContain("Team name");
  });

  it("null scope renders NO teamName row", () => {
    const state: OnboardingExtractedState = {
      ...emptyOnboardingState(),
      okrScope: null,
      teamName: null,
    };
    const output = formatStateForPrompt(state);
    expect(output).not.toContain("Team name");
  });
});

describe("getPriorOnboardingState", () => {
  it("returns empty state for fresh conversation (no assistant messages with metadata)", () => {
    const result = getPriorOnboardingState([
      { role: "user", metadata: null },
      { role: "assistant", metadata: null }, // initial greeting
    ]);
    expect(result).toEqual(emptyOnboardingState());
  });

  it("returns the most recent assistant message's onboardingState (chronological oldest→newest input)", () => {
    // The route passes chronologically-ordered history (the same array it
    // sends to Anthropic), so the helper must scan from the END to find the
    // most recent assistant turn.
    const older: Partial<OnboardingExtractedState> = {
      companyDescription: "B2B SaaS for OKRs",
      // headcount not yet known on the older turn
    };
    const newer: Partial<OnboardingExtractedState> = {
      companyDescription: "B2B SaaS for OKRs",
      headcount: 25,
    };
    const result = getPriorOnboardingState([
      { role: "assistant", metadata: { onboardingState: older } },
      { role: "user", metadata: null },
      { role: "assistant", metadata: { onboardingState: newer } },
    ]);
    expect(result.headcount).toBe(25);
    expect(result.companyDescription).toBe("B2B SaaS for OKRs");
  });

  it("merges partial state with empty defaults so consumers always see all 7 fields", () => {
    const partial: Partial<OnboardingExtractedState> = { headcount: 25 };
    const result = getPriorOnboardingState([
      { role: "assistant", metadata: { onboardingState: partial } },
    ]);
    expect(result.headcount).toBe(25);
    expect(result.companyDescription).toBeNull();
    expect(result.stage).toBeNull();
  });

  it("ignores assistant messages whose metadata lacks onboardingState (e.g. greeting)", () => {
    // Chronological order: older message is first, newer (greeting-like) last.
    // Helper should skip the most-recent message that has metadata-but-no-
    // onboardingState and fall back to the earlier one that DOES have it.
    const result = getPriorOnboardingState([
      {
        role: "assistant",
        metadata: {
          onboardingState: { companyDescription: "from older turn" },
        },
      },
      { role: "assistant", metadata: { somethingElse: true } },
    ]);
    expect(result.companyDescription).toBe("from older turn");
  });
});

describe("parseOnboardingToolResponse", () => {
  it("returns null when response has no tool_use block", () => {
    const msg: Anthropic.Message = {
      id: "x",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-6",
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: null,
        cache_read_input_tokens: null,
      },
      content: [{ type: "text", text: "I'm afraid I can't help with that." }],
    } as Anthropic.Message;
    expect(parseOnboardingToolResponse(msg)).toBeNull();
  });

  it("returns null when tool_use block has the wrong tool name", () => {
    const msg: Anthropic.Message = {
      id: "x",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-6",
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: null,
        cache_read_input_tokens: null,
      },
      content: [
        { type: "tool_use", id: "tu_1", name: "some_other_tool", input: {} },
      ],
    } as Anthropic.Message;
    expect(parseOnboardingToolResponse(msg)).toBeNull();
  });

  it("builds response = acknowledgment + nextQuestion separated by blank line", () => {
    const msg = makeToolMessage({
      extracted: {
        ...emptyOnboardingState(),
        companyDescription: "B2B SaaS for OKRs",
      },
      acknowledgment: "Love it—OKR tracking, very relevant space!",
      nextQuestion: "How many people work at your company?",
      isComplete: false,
    });
    const result = parseOnboardingToolResponse(msg);
    expect(result).not.toBeNull();
    expect(result!.response).toBe(
      "Love it—OKR tracking, very relevant space!\n\nHow many people work at your company?",
    );
    expect(result!.extracted.companyDescription).toBe("B2B SaaS for OKRs");
    expect(result!.isComplete).toBe(false);
  });

  it("falls back to nextQuestion-only when acknowledgment is empty", () => {
    const msg = makeToolMessage({
      extracted: emptyOnboardingState(),
      acknowledgment: "",
      nextQuestion: "What does your company do?",
      isComplete: false,
    });
    const result = parseOnboardingToolResponse(msg);
    expect(result!.response).toBe("What does your company do?");
  });

  // Repro of the 2026-05-08 deterministic failure — "25 people across
  // engineering, product, and design" must land BOTH headcount=25 AND
  // teamStructure=non-null. Pre-fix Sonnet would mis-classify and lose Q2.
  it("repro: '25 people across engineering, product, and design' fills BOTH headcount AND teamStructure", () => {
    const msg = makeToolMessage({
      extracted: {
        companyDescription: "B2B SaaS for OKR and execution tracking",
        headcount: 25,
        stage: null,
        annualGoals: null,
        challenges: null,
        teamStructure: "engineering, product, design",
        cadence: null,
      },
      acknowledgment: "Nice — a focused team of 25 across engineering, product, and design.",
      nextQuestion: "What stage is the company at — Startup, Growth, Scale-up, or Enterprise?",
      isComplete: false,
    });
    const result = parseOnboardingToolResponse(msg);
    expect(result!.extracted.headcount).toBe(25);
    expect(result!.extracted.teamStructure).toBe("engineering, product, design");
    // The next question must NOT re-ask Q1 or Q2 — it must move forward to Q3.
    expect(result!.nextQuestion.toLowerCase()).not.toMatch(/what does your company do/);
    expect(result!.nextQuestion.toLowerCase()).not.toMatch(/how many people/);
  });

  it("derives isComplete=true when all required fields are filled even if model says false", () => {
    // Defense in depth: if the model forgets to set isComplete=true on the
    // final turn, the parser fills it in based on the actual state.
    const msg = makeToolMessage({
      extracted: {
        companyDescription: "B2B SaaS",
        userRole: "CEO",
        okrScope: "company",
        teamName: null,
        headcount: 25,
        stage: "Growth",
        annualGoals: ["grow ARR 2x"],
        challenges: ["churn"],
        teamStructure: "engineering, product, design",
        cadence: "quarterly with bi-weekly check-ins",
      },
      acknowledgment: "Got it.",
      nextQuestion: "Anything else?",
      isComplete: false,
    });
    const result = parseOnboardingToolResponse(msg);
    expect(result!.isComplete).toBe(true);
  });

  it("rejects malformed tool input (no extracted)", () => {
    const msg = makeToolMessage({
      acknowledgment: "ok",
      nextQuestion: "next?",
      isComplete: false,
    });
    expect(parseOnboardingToolResponse(msg)).toBeNull();
  });

  it("rejects malformed tool input (no nextQuestion)", () => {
    const msg = makeToolMessage({
      extracted: emptyOnboardingState(),
      acknowledgment: "ok",
      isComplete: false,
    });
    expect(parseOnboardingToolResponse(msg)).toBeNull();
  });
});

// Cross-turn regression: simulates the exact 2026-05-08 reproduction sequence
// (Q1, Q2 with department list, then turn 4) end-to-end at the parse + state
// merge layer. Verifies that state from turn 2 SURVIVES into turn 4 — which is
// exactly what was breaking pre-fix.
describe("end-to-end state survival across turns", () => {
  it("turn 2 state is visible to turn 3+ via getPriorOnboardingState", () => {
    // After turn 2 ("We make B2B SaaS for OKR tracking") the assistant message
    // metadata stores companyDescription.
    const turn2Msg = makeToolMessage({
      extracted: {
        ...emptyOnboardingState(),
        companyDescription: "B2B SaaS for OKR and execution tracking",
      },
      acknowledgment: "Love it—OKR tracking, very relevant.",
      nextQuestion: "How many people work at your company?",
      isComplete: false,
    });
    const turn2 = parseOnboardingToolResponse(turn2Msg)!;

    // After turn 3 ("25 people across engineering, product, and design") the
    // metadata stores Q1, Q2, AND Q6. This is the moment that broke pre-fix.
    const turn3Msg = makeToolMessage({
      extracted: {
        ...turn2.extracted,
        headcount: 25,
        teamStructure: "engineering, product, design",
      },
      acknowledgment: "Nice, a focused team of 25.",
      nextQuestion: "What stage is the company at?",
      isComplete: false,
    });
    const turn3 = parseOnboardingToolResponse(turn3Msg)!;

    // Now simulate the route loading prior state for turn 4. The history is
    // passed in chronological (oldest→newest) order — the same shape the
    // route sends to Anthropic. The helper scans from the END so it finds
    // turn3's fully-merged metadata.
    const history = [
      { role: "assistant", metadata: { onboardingState: turn2.extracted } },
      { role: "user", metadata: null },
      { role: "assistant", metadata: { onboardingState: turn3.extracted } },
      { role: "user", metadata: null },
    ];
    const priorForTurn4 = getPriorOnboardingState(history);

    // Pre-fix bug: Q2 (headcount) would be lost on turn 4. Post-fix: it survives.
    expect(priorForTurn4.headcount).toBe(25);
    expect(priorForTurn4.companyDescription).toBe(
      "B2B SaaS for OKR and execution tracking",
    );
    expect(priorForTurn4.teamStructure).toBe("engineering, product, design");
    // Q3-Q5, Q7 still null — those are what should be asked next.
    expect(priorForTurn4.stage).toBeNull();
  });
});

describe("first-turn behavior", () => {
  it("tool input schema accepts a chips array on first turn", () => {
    const schema = ONBOARDING_TOOL.input_schema;
    expect((schema as any).properties.chips).toBeDefined();
    expect((schema as any).properties.chips.type).toEqual(["array", "null"]);
  });

  it("tool description forbids a welcome turn", () => {
    expect(ONBOARDING_TOOL.description).toMatch(/never reply in plain text/i);
    const inputSchemaJson = JSON.stringify(ONBOARDING_TOOL.input_schema);
    expect(inputSchemaJson).not.toMatch(/welcome/i);
  });
});

describe("chips parsing safety", () => {
  it("returns null when all chip items are malformed", () => {
    const message = makeToolMessage({
      extracted: { companyDescription: null, headcount: null, stage: null, annualGoals: null, challenges: null, teamStructure: null, cadence: null },
      acknowledgment: "",
      nextQuestion: "What does your company do?",
      isComplete: false,
      chips: [{}, { wrong: "key" }, 42, null],
    });
    const parsed = parseOnboardingToolResponse(message);
    expect(parsed).not.toBeNull();
    expect(parsed!.chips).toBeNull();
  });

  it("returns null when chips field is missing entirely", () => {
    const message = makeToolMessage({
      extracted: { companyDescription: "x", headcount: 1, stage: "Startup", annualGoals: ["g"], challenges: ["c"], teamStructure: "t", cadence: "q" },
      acknowledgment: "",
      nextQuestion: "Done.",
      isComplete: true,
    });
    const parsed = parseOnboardingToolResponse(message);
    expect(parsed!.chips).toBeNull();
  });

  it("preserves valid chip items and drops only the malformed ones", () => {
    const message = makeToolMessage({
      extracted: { companyDescription: null, headcount: null, stage: null, annualGoals: null, challenges: null, teamStructure: null, cadence: null },
      acknowledgment: "",
      nextQuestion: "What does your company do?",
      isComplete: false,
      chips: [{ label: "Good" }, {}, { label: "Also good" }, 42],
    });
    const parsed = parseOnboardingToolResponse(message);
    expect(parsed!.chips).toEqual([{ label: "Good" }, { label: "Also good" }]);
  });
});

describe("onboarding-state role/team fields", () => {
  it("emptyOnboardingState includes the new fields as null", () => {
    const s = emptyOnboardingState();
    expect(s.userRole).toBeNull();
    expect(s.okrScope).toBeNull();
    expect(s.teamName).toBeNull();
  });

  it("tool schema exposes userRole, okrScope, teamName", () => {
    const props = (ONBOARDING_TOOL.input_schema as any).properties.extracted.properties;
    expect(props.userRole).toBeDefined();
    expect(props.okrScope).toBeDefined();
    expect(props.okrScope.enum).toContain("team");
    expect(props.okrScope.enum).toContain("company");
    expect(props.teamName).toBeDefined();
  });

  it("completion requires userRole + okrScope but NOT teamName", () => {
    // teamName stays null for company scope; that must still be 'complete'
    const company = {
      ...emptyOnboardingState(),
      companyDescription: "B2B SaaS", headcount: 25, stage: "Growth" as const,
      annualGoals: ["grow"], challenges: ["churn"], teamStructure: "eng/product",
      cadence: "quarterly", userRole: "CEO", okrScope: "company" as const, teamName: null,
    };
    expect(isStateComplete(company)).toBe(true);

    const missingScope = { ...company, okrScope: null };
    expect(isStateComplete(missingScope)).toBe(false);
  });

  it("team scope + null teamName → NOT complete (teamName is required for team scope)", () => {
    const team = {
      ...emptyOnboardingState(),
      companyDescription: "B2B SaaS", headcount: 25, stage: "Growth" as const,
      annualGoals: ["grow"], challenges: ["churn"], teamStructure: "eng/product",
      cadence: "quarterly", userRole: "Director of Product", okrScope: "team" as const, teamName: null,
    };
    expect(isStateComplete(team)).toBe(false);
  });

  it("team scope + teamName filled → complete", () => {
    const team = {
      ...emptyOnboardingState(),
      companyDescription: "B2B SaaS", headcount: 25, stage: "Growth" as const,
      annualGoals: ["grow"], challenges: ["churn"], teamStructure: "eng/product",
      cadence: "quarterly", userRole: "Director of Product", okrScope: "team" as const, teamName: "Product",
    };
    expect(isStateComplete(team)).toBe(true);
  });

  it("company scope + null teamName → still complete (teamName not required for company scope)", () => {
    const company = {
      ...emptyOnboardingState(),
      companyDescription: "B2B SaaS", headcount: 25, stage: "Growth" as const,
      annualGoals: ["grow"], challenges: ["churn"], teamStructure: "eng/product",
      cadence: "quarterly", userRole: "CEO", okrScope: "company" as const, teamName: null,
    };
    expect(isStateComplete(company)).toBe(true);
  });

  it("parse carries the new fields through from tool input", () => {
    const msg: any = {
      content: [{
        type: "tool_use", name: "submit_onboarding_state",
        input: {
          extracted: { userRole: "Director of Product", okrScope: "team", teamName: "Product" },
          acknowledgment: "Got it.", nextQuestion: "What does your company do?", isComplete: false,
        },
      }],
    };
    const parsed = parseOnboardingToolResponse(msg)!;
    expect(parsed.extracted.userRole).toBe("Director of Product");
    expect(parsed.extracted.okrScope).toBe("team");
    expect(parsed.extracted.teamName).toBe("Product");
  });

  it("formatStateForPrompt shows role + OKR scope rows", () => {
    const s = { ...emptyOnboardingState(), userRole: "Director of Product", okrScope: "team" as const, teamName: "Product" };
    const out = formatStateForPrompt(s);
    expect(out).toMatch(/Your role/);
    expect(out).toMatch(/OKR scope/);
  });
});
