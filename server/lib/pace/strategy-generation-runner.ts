import type { MetricRead } from "@shared/onboarding-signals";
import type { ModelClient } from "../ai/provider";
import { AI_MODELS } from "../ai-models";
import {
  STRATEGY_GENERATION_TOOL,
  STRATEGY_GENERATION_TOOL_NAME,
  STRATEGY_GENERATION_SYSTEM_PROMPT,
  parseStrategyGenerationToolResponse,
  validateGeneratedStrategy,
  formatPlanPeriodForPrompt,
  buildRetryPrompt,
  type StrategyGenerationOutput,
} from "./strategy-generation";

/**
 * Persona-reinforcement appended to the system prompt so the model stays in
 * character as Pace even in the non-streaming (forced-tool-use) path.
 */
const PERSONA_REINFORCEMENT_V2 = `
Reason in-character as Pace, the strategic co-pilot. Speak as Pace would —
first-person, in-character, in your own voice. Never refer to yourself as
Claude, Sonnet, an AI, an assistant, a language model, or anything similar.
You are Pace. Reason as Pace.`.trim();

interface StrategyPayloadOf<KeyResult> {
  objectives: Array<{
    title: string;
    description: string;
    keyResults: KeyResult[];
  }>;
  initiatives: Array<{
    title: string;
    description: string;
    linkedObjective: string;
    startDate?: string;
    endDate?: string;
  }>;
  focusArea: string;
  insight: string;
}

/**
 * A draft as the model wrote it. Its baselines are unchecked: only
 * lockBaselines (server/lib/onboarding/baseline-lock.ts) turns it into the
 * payload persistOnboardingStrategy takes, and the two key result shapes are
 * not assignable, so a draft cannot be saved without the lock.
 */
export type ModelStrategyPayload = StrategyPayloadOf<{
  title: string;
  target: string;
  targetQuote?: string;
  unit?: string;
  baseline?: string;
  readKey?: string;
}>;

/**
 * The `dataToSave` shape persistOnboardingStrategy writes. A baseline is a
 * read (`read` attached), a number the user stated, or null: never a number
 * the model typed.
 */
export type LegacyStrategyPayload = StrategyPayloadOf<{
  title: string;
  target: string;
  targetQuote?: string;
  unit?: string;
  baseline: string | null;
  read?: MetricRead;
}>;

/**
 * Hardcoded fallback strategy used when both generation attempts fail
 * validation. The result is marked `isFallback`, and the draft review screen
 * says so and offers to draft again. Nobody measured anything here, so it
 * carries no baselines.
 */
export function getStrategyGenerationFallbackData(): ModelStrategyPayload {
  return {
    objectives: [
      {
        title: "Accelerate Growth",
        description: "Drive sustainable business growth",
        keyResults: [
          { title: "Increase revenue by 25%", target: "25" },
          { title: "Acquire 1000 new customers", target: "1000" },
          { title: "Improve retention to 90%", target: "90" },
        ],
      },
      {
        title: "Build World-Class Product",
        description: "Create exceptional user experiences",
        keyResults: [
          { title: "Achieve NPS of 50+", target: "50" },
          { title: "Reduce churn to 5%", target: "5" },
          { title: "Launch 3 major features", target: "3" },
        ],
      },
      {
        title: "Scale the Team",
        description: "Build a high-performing organization",
        keyResults: [
          { title: "Hire 10 key roles", target: "10" },
          { title: "Employee satisfaction 4.5/5", target: "4.5" },
          { title: "Complete leadership training", target: "100" },
        ],
      },
    ],
    // 4-step frame: the fallback draft must not smuggle initiatives back in.
    initiatives: [],
    focusArea: "Strategic Growth",
    insight: "Based on your context, I've created a balanced framework focusing on growth, product excellence, and team building.",
  };
}

/**
 * Result type returned by runStrategyGenerationV2.
 * `isFallback: true` means the runner could not validate a real AI response and
 * fell back to the hardcoded placeholder payload — the route must surface this
 * to the client so it can render DegradedDraftState instead of a success screen.
 */
export interface StrategyGenerationResult {
  data: ModelStrategyPayload;
  isFallback: boolean;
}

/**
 * Forced tool-use strategy generation orchestrator.
 *
 * Flow: parse → validate → retry once on failure (with the validation errors
 * as a follow-up user message) → fall back to placeholder data on second failure.
 *
 * @param scopeContext Optional scope-framing block built by `buildScopeFramingLine`.
 *   When provided, it is injected between the base system prompt and the plan-period
 *   section so the model drafts OKRs at the correct altitude (team vs company).
 *   Defaults to "" (no framing) when omitted for backward compatibility.
 * @param modelId Model id to request. Defaults to AI_MODELS.sonnet (today's
 *   hardcoded behavior) so any caller not yet passing it is unaffected -
 *   pass `resolved.modelId` from the caller's getModelClient("engine", ...) resolve.
 */
export async function runStrategyGenerationV2(
  anthropicClient: ModelClient,
  aiMessages: Array<{ role: "user" | "assistant"; content: string }>,
  planStart: Date,
  planEnd: Date,
  onTokens: (input: number, output: number) => void,
  scopeContext: string = "",
  modelId: string = AI_MODELS.sonnet,
): Promise<StrategyGenerationResult> {
  const planPeriodSection = formatPlanPeriodForPrompt(planStart, planEnd);
  const dynamicSystemPrompt = [
    STRATEGY_GENERATION_SYSTEM_PROMPT,
    planPeriodSection,
    scopeContext,
    PERSONA_REINFORCEMENT_V2,
  ].filter(Boolean).join("\n\n");

  let parsed: StrategyGenerationOutput | null = null;
  let attempts = 0;
  let lastErrors: string[] = [];

  while (attempts < 2) {
    attempts++;
    const messagesForCall =
      attempts === 1
        ? aiMessages
        : [...aiMessages, { role: "user" as const, content: buildRetryPrompt(lastErrors) }];

    const apiResponse = await anthropicClient.messages.create({
      model: modelId,
      max_tokens: 4096,
      system: dynamicSystemPrompt,
      messages: messagesForCall,
      tools: [STRATEGY_GENERATION_TOOL],
      tool_choice: { type: "tool", name: STRATEGY_GENERATION_TOOL_NAME },
    });
    onTokens(apiResponse.usage.input_tokens, apiResponse.usage.output_tokens);

    parsed = parseStrategyGenerationToolResponse(apiResponse);
    if (!parsed) {
      console.warn("[/generate-okrs v2] tool response unparseable on attempt", attempts);
      lastErrors = ["Tool response was not in the expected shape — call the tool with all required fields."];
      continue;
    }

    const validation = validateGeneratedStrategy(parsed);
    if (validation.ok) {
      console.log("[/generate-okrs v2] passed validation on attempt", attempts);
      // Translate parsed output to legacy `dataToSave` shape so DB-write code is unchanged.
      // initiatives are no longer generated during onboarding (4-step frame) —
      // the legacy payload keeps the field, always [].
      return {
        data: {
          objectives: parsed.objectives,
          initiatives: [],
          focusArea: parsed.focusArea,
          insight: parsed.insight,
        },
        isFallback: false,
      };
    }

    console.warn(
      "[/generate-okrs v2] validation failed on attempt",
      attempts,
      "errors:",
      validation.errors,
    );
    lastErrors = validation.errors;
  }

  // Both attempts failed. Fall back to legacy default data.
  // Per eng-review D4: silent fallback to placeholder OKRs is a known UX gap.
  // Phase 2 (draft/commit pattern + Success redesign) will fix this — users will
  // review + approve generated strategy before save.
  console.error(
    "[/generate-okrs v2] both attempts failed validation. Falling back to defaults. lastErrors:",
    lastErrors,
  );

  return { data: getStrategyGenerationFallbackData(), isFallback: true };
}
