import type Anthropic from "@anthropic-ai/sdk";
import { planWindowMonths, type OnboardingExtractedState } from "@shared/onboarding";
import { BRAND } from "@shared/brand";
import { NO_DASH_RULE, stripDashes } from "./voice-contract";

/**
 * Forced-tool-use strategy generation.
 *
 * Replaces the prompt-style JSON output flow that ran in /api/pulse/generate-okrs
 * pre-2026-05-09. That flow was fragile to Sonnet's per-call formatting choices
 * and produced systematic shortfalls — initiatives without per-item dates fell
 * back to a uniform `today + 90` default, and the prompt had no awareness of
 * "today" so plans drifted to Jan-1-of-current-year defaults.
 *
 * Fix: force Sonnet to call this single tool with an explicit field schema. The
 * route receives `parseStrategyGenerationToolResponse` output, validates it
 * structurally (objective count, KR presence per objective), retries once on
 * validation failure, and falls back to default placeholders only if validation
 * fails twice.
 *
 * 2026-06-10 (4-step frame): initiative generation removed from onboarding
 * entirely — the tool emits objectives/focusArea/insight only. Initiatives
 * move to the grounded first-visit flow (separate sub-project).
 */

export const STRATEGY_GENERATION_TOOL_NAME = "submit_strategy_generation";

export type KrUnit = "%" | "count" | "$" | "users" | "points" | "days";

const VALID_KR_UNITS: readonly KrUnit[] = ["%", "count", "$", "users", "points", "days"] as const;

export interface StrategyGenerationKr {
  title: string;
  /** A number the model says the user stated. Unchecked: lockBaselines decides what is saved. */
  baseline?: string;
  /** Names a read under "Numbers read from connected tools"; the server fills the baseline from it. */
  readKey?: string;
  target: string;
  targetQuote?: string;
  unit: KrUnit;
}

export interface StrategyGenerationObjective {
  title: string;
  description: string;
  keyResults: StrategyGenerationKr[];
}

export interface StrategyGenerationOutput {
  objectives: StrategyGenerationObjective[];
  focusArea: string;
  insight: string;
}

// The shape of a first draft. The tool schema, the system prompt and the
// validator's retry messages all quote these two lines, so they cannot say
// different things.
const OBJECTIVE_COUNT_RULE =
  "2 objectives by default, up to 4 only when the user's answers name more distinct outcomes than 2 objectives can hold";
const KEY_RESULT_COUNT_RULE = "3 key results per objective by default, never fewer than 2 or more than 4";

export const STRATEGY_GENERATION_TOOL: Anthropic.Tool = {
  name: STRATEGY_GENERATION_TOOL_NAME,
  description:
    "Submit the user's draft OKR strategy in one structured call. " +
    "You MUST respond by calling this tool — never reply in plain text.",
  input_schema: {
    type: "object",
    required: ["objectives", "focusArea", "insight"],
    properties: {
      objectives: {
        type: "array",
        description: `${OBJECTIVE_COUNT_RULE}. Each is qualitative and must answer 'what do we want to achieve?', outcome-oriented, not a project list.`,
        items: {
          type: "object",
          required: ["title", "description", "keyResults"],
          properties: {
            title: { type: "string", description: "Short, ambitious objective title." },
            description: { type: "string", description: "1-2 sentence explanation." },
            keyResults: {
              type: "array",
              description: `${KEY_RESULT_COUNT_RULE}. Each is measurable and outcome-oriented.`,
              items: {
                type: "object",
                required: ["title", "target", "unit"],
                properties: {
                  title: { type: "string" },
                  baseline: {
                    type: "string",
                    description:
                      "Only a number the user stated in this conversation for where this stands today. Leave it out otherwise.",
                  },
                  readKey: {
                    type: "string",
                    description:
                      "The readKey of a number under 'Numbers read from connected tools' when this Key Result measures exactly that number.",
                  },
                  targetQuote: { type: "string", description: "Exact clause from a user message explicitly stating this target for this planning period. Omit for all suggestions, including intermediate milestones." },
                  target: { type: "string", description: "Target value as a numeric string." },
                  unit: {
                    type: "string",
                    enum: ["%", "count", "$", "users", "points", "days"],
                    description:
                      "Choose the right unit per KR — do NOT default everything to '%'. Use '$' for revenue, 'users' for user counts, etc.",
                  },
                },
              },
            },
          },
        },
      },
      focusArea: {
        type: "string",
        description: "1-3 words — the main focus of this strategy (e.g., 'Revenue Growth', 'Reducing Churn').",
      },
      insight: {
        type: "string",
        description: "1-2 sentence insight about the strategy and why it's framed this way.",
      },
    },
  },
};

/**
 * Pulls the `submit_strategy_generation` tool_use block out of the Anthropic
 * response and validates the SHAPE only. Returns null if the response is
 * malformed (callers should retry or fall back to mock).
 *
 * Note: this validates structure, not values. Use `validateGeneratedStrategy`
 * to confirm the strategy is structurally sound (objective count, KR presence).
 */
export function parseStrategyGenerationToolResponse(
  message: Anthropic.Message,
): StrategyGenerationOutput | null {
  const toolUse = message.content.find(
    (c): c is Anthropic.ToolUseBlock =>
      c.type === "tool_use" && c.name === STRATEGY_GENERATION_TOOL_NAME,
  );
  if (!toolUse) return null;

  const input = toolUse.input as Partial<StrategyGenerationOutput>;
  if (!input || typeof input !== "object") return null;

  if (!Array.isArray(input.objectives) || input.objectives.length === 0) return null;
  for (const obj of input.objectives) {
    if (!obj || typeof obj.title !== "string" || typeof obj.description !== "string") return null;
    if (!Array.isArray(obj.keyResults) || obj.keyResults.length === 0) return null;
    for (const kr of obj.keyResults) {
      if (!kr || typeof kr.title !== "string") return null;
      if (typeof kr.target !== "string") return null;
      // Both optional; a null the model sends for one counts as left out.
      if (kr.baseline != null && typeof kr.baseline !== "string") return null;
      if (kr.readKey != null && typeof kr.readKey !== "string") return null;
      if (typeof kr.unit !== "string" || !VALID_KR_UNITS.includes(kr.unit as KrUnit)) return null;
    }
  }

  if (typeof input.focusArea !== "string") return null;
  if (typeof input.insight !== "string") return null;

  // Explicit reconstruction — a whole-object cast would leave a stray
  // `initiatives` key intact if the model still emits one.
  // Every string the user will read goes through stripDashes (kit copy rule).
  const objectives = (input.objectives as StrategyGenerationObjective[]).map((obj) => ({
    ...obj,
    title: stripDashes(obj.title),
    description: stripDashes(obj.description),
    keyResults: obj.keyResults.map((kr) => ({ ...kr, title: stripDashes(kr.title) })),
  }));
  return {
    objectives,
    focusArea: stripDashes(input.focusArea),
    insight: stripDashes(input.insight),
  };
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateGeneratedStrategy(output: StrategyGenerationOutput): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Hard errors — these keep the runner's retry path live (REVIEW REPORT
  // Finding A): after the initiative-date loop was removed, errors would
  // otherwise always be empty and validation.ok permanently true, making
  // buildRetryPrompt dead code.
  if (output.objectives.length === 0) {
    errors.push(`strategy has zero objectives; generate ${OBJECTIVE_COUNT_RULE}`);
  } else if (output.objectives.length < 2) {
    errors.push(
      `strategy has only ${output.objectives.length} objective, a lone objective is not a strategy; generate ${OBJECTIVE_COUNT_RULE}`,
    );
  }

  for (const obj of output.objectives) {
    if (!Array.isArray(obj.keyResults) || obj.keyResults.length === 0) {
      errors.push(
        `objective "${obj.title}" has no key results; generate ${KEY_RESULT_COUNT_RULE}`,
      );
    }
  }

  // Soft-warn on objective count outside [2, 4]
  if (output.objectives.length < 2 || output.objectives.length > 4) {
    warnings.push(`objective count ${output.objectives.length} is outside 2 to 4 (${OBJECTIVE_COUNT_RULE})`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

function toISODate(d: Date): string {
  return d.toISOString().split("T")[0];
}

export function formatPlanPeriodForPrompt(planStart: Date, planEnd: Date): string {
  const startStr = toISODate(planStart);
  const endStr = toISODate(planEnd);
  return `
Plan period: ${startStr} → ${endStr} (rolling ${planWindowMonths(planStart, planEnd)} months from today)
Today is ${startStr}. Key results must be achievable within this period.
`.trim();
}

export const STRATEGY_GENERATION_SYSTEM_PROMPT = `You are Pace, the senior AI strategy consultant for ${BRAND.name}, with deep expertise in OKRs, product strategy, and execution.

## CRITICAL: Tool-Use Contract
You MUST respond by calling the submit_strategy_generation tool. Do NOT write any plain text outside the tool — the user's onboarding flow will not see anything except the structured tool input you submit.

## Your Expertise
- 15+ years guiding startups and scale-ups on OKR frameworks
- Experience across SaaS, marketplace, fintech, healthtech, consumer products
- Deep understanding of how strategy differs by company stage

## Writing Style
- ${NO_DASH_RULE}

## Evidence and time
Keep annual goals annual. For a shorter plan propose distinct, achievable interim milestones unless the user gave period-specific targets. Explain the assumption in insight. Never promote an annual target to a quarterly commitment.
Only claim causes, cohort behavior, effect sizes or revenue impacts backed by provided evidence. State other explanations as hypotheses to test. Preserve metric direction. Avoid absolute objective promises inconsistent with partial targets.

## OKR Best Practices You Follow

**Objectives:**
- Qualitative, ambitious, and inspiring
- Answer "What do we want to achieve?"
- ${OBJECTIVE_COUNT_RULE} (more indicates lack of focus)

**Key Results:**
- Quantitative, measurable, time-bound
- Answer "How will we know we achieved it?"
- ${KEY_RESULT_COUNT_RULE}
- Must be OUTCOMES, not outputs
- Never assume a baseline. With no readKey and no number from the user, leave it out: the user adds it with the first check-in.
- Choose the right unit per KR: '%' for rates, 'count' for absolute numbers, '$' for revenue, 'users' for user counts, 'points' for scores, 'days' for time metrics. Do NOT default everything to '%'.

## How Many to Generate
Default to 2 objectives with 3 key results each, as described above. Quality over quantity. Every item should be directly informed by what the user shared during onboarding.`;

/**
 * Builds the scope-framing block injected into the generation system prompt so
 * the model drafts OKRs at the right altitude. Empty string when scope is unknown
 * (the model falls back to its default company-level behavior).
 */
const SCOPE_FRAMING_MAX_LEN = 80;

export function buildScopeFramingLine(
  state: Pick<OnboardingExtractedState, "okrScope" | "teamName" | "userRole">,
): string {
  const role = state.userRole?.trim().slice(0, SCOPE_FRAMING_MAX_LEN) ?? "";
  const rolePart = role ? ` The user is a ${role}.` : "";
  if (state.okrScope === "team" && state.teamName?.trim()) {
    const team = state.teamName.trim().slice(0, SCOPE_FRAMING_MAX_LEN);
    return `## OKR Altitude\nGenerate **team-level** objectives for the "${team}" team — the goals THIS team owns, not company-wide objectives.${rolePart} Frame every objective and key result at the team's altitude.`;
  }
  if (state.okrScope === "company") {
    return `## OKR Altitude\nGenerate **company-level** objectives for the whole company.${rolePart}`;
  }
  return "";
}

export function buildRetryPrompt(errors: string[]): string {
  const bulletList = errors.map((e) => `  - ${e}`).join("\n");
  return `Your previous response had validation errors:

${bulletList}

Fix these issues and resubmit by calling submit_strategy_generation again.`;
}
