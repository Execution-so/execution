import type Anthropic from "@anthropic-ai/sdk";
import { AI_MODELS, usesAdaptiveSonnet } from "../ai-models";
import {
  STRATEGY_GENERATION_TOOL,
  STRATEGY_GENERATION_SYSTEM_PROMPT,
  parseStrategyGenerationToolResponse,
  validateGeneratedStrategy,
  formatPlanPeriodForPrompt,
} from "./strategy-generation";
import {
  runStrategyGenerationV2,
  type StrategyGenerationResult,
  type LegacyStrategyPayload,
} from "./strategy-generation-runner";
import { createThinkingTextFilter } from "./thinking-text-filter";

export interface StreamingEmitter {
  thinking(delta: string): void;
  drafting(): void;
}

/**
 * Appended to the system prompt to coax Sonnet to reason in-character as Pace
 * and call the tool, even when tool_choice is "auto" (required by the Anthropic
 * API constraint: forced tool_choice is incompatible with extended thinking).
 */
const PERSONA_REINFORCEMENT = `
Reason in-character as Pace, the strategic co-pilot. Speak as Pace would —
first-person, in-character, in your own voice. Never refer to yourself as
Claude, Sonnet, an AI, an assistant, a language model, or anything similar.
You are Pace. Reason as Pace.`.trim();

/**
 * Returns the thinking budget token count, overridable via env var.
 * Minimum 1024 to avoid SDK rejection.
 */
function getThinkingBudget(): number {
  const envValue = process.env.PACE_GENERATION_THINKING_BUDGET;
  if (envValue) {
    const n = parseInt(envValue, 10);
    if (Number.isFinite(n) && n >= 1024) return n;
  }
  return 8192;
}

/** Reserve for visible tool_use output beyond the thinking budget. */
const VISIBLE_OUTPUT_RESERVE = 8192;

function getMaxTokens(thinkingBudget: number): number {
  return thinkingBudget + VISIBLE_OUTPUT_RESERVE;
}

/**
 * Streaming strategy generation runner with extended thinking.
 *
 * Drives a streamed Sonnet call with extended thinking enabled, distributes
 * thinking deltas (redacted through ThinkingTextFilter) via `emitter.thinking`,
 * then parses and validates the final tool_use block.
 *
 * On validation failure OR mid-stream error, emits `emitter.drafting()` and
 * silently falls back to `runStrategyGenerationV2` (Approach B — forced-tool
 * fallback, no extended thinking). AbortError is always re-thrown and never
 * recovered — calling the fallback for an aborted request would bill tokens
 * the user never sees.
 *
 * Architecture invariants:
 * - `tool_choice: { type: "auto" }` is required — forced tool_choice is
 *   incompatible with the Anthropic extended-thinking API.
 * - `{ signal }` must be passed as the SECOND argument to `messages.stream` so
 *   the SDK closes the underlying HTTPS connection on abort. The manual
 *   `if (signal.aborted) throw` inside the for-await loop is not sufficient.
 */
export async function runStrategyGenerationStreaming(
  anthropic: Anthropic,
  aiMessages: Array<{ role: "user" | "assistant"; content: string }>,
  planStart: Date,
  planEnd: Date,
  emitter: StreamingEmitter,
  onTokens: (input: number, output: number) => void,
  signal: AbortSignal,
  scopeContext: string = "",
  // Defaults to AI_MODELS.sonnet (today's hardcoded behavior) so any caller not
  // yet passing it is unaffected - pass `resolved.modelId` from the caller's
  // getModelClient("engine", ...) resolve.
  modelId: string = AI_MODELS.sonnet,
): Promise<StrategyGenerationResult> {
  const planPeriodSection = formatPlanPeriodForPrompt(planStart, planEnd);
  const systemPrompt = [
    STRATEGY_GENERATION_SYSTEM_PROMPT,
    planPeriodSection,
    scopeContext,
    PERSONA_REINFORCEMENT,
  ].filter(Boolean).join("\n\n");

  const filter = createThinkingTextFilter();

  const thinkingBudget = getThinkingBudget();

  const stream = anthropic.messages.stream(
    {
      model: modelId,
      max_tokens: getMaxTokens(thinkingBudget),
      ...(usesAdaptiveSonnet(modelId) ? {} : { thinking: { type: "enabled" as const, budget_tokens: thinkingBudget } }),
      // MUST be "auto" — forced tool_choice is rejected when thinking is enabled.
      tool_choice: { type: "auto" },
      tools: [STRATEGY_GENERATION_TOOL],
      system: systemPrompt,
      messages: aiMessages,
    },
    { signal },
  );

  try {
    for await (const event of stream) {
      // Respect abort mid-stream — re-throw so caller knows the request was
      // cancelled. Do NOT fall back: that would bill tokens for a dead request.
      if (signal.aborted) {
        throw Object.assign(new Error("Aborted by client"), { name: "AbortError" });
      }

      if (event.type === "content_block_delta") {
        const d = event.delta;
        // Only forward thinking_delta to the emitter — NOT input_json_delta or
        // other block types (those carry the tool call payload, not reasoning).
        if (d?.type === "thinking_delta" && typeof d.thinking === "string") {
          const safe = filter.process(d.thinking);
          if (safe) emitter.thinking(safe);
        }
      }
    }
  } catch (err: any) {
    // AbortError is re-thrown — never recovered.
    if (err?.name === "AbortError") throw err;

    // Re-throw non-transient 4xx errors — the legacy runner would hit the same
    // failure (auth, rate-limit-exhausted, request-shape). Silent fallback would
    // double-bill and bury the real ops issue. 408 (timeout) and 429 (rate limit)
    // are transient enough to retry via legacy runner.
    if (
      typeof err?.status === "number" &&
      err.status >= 400 &&
      err.status < 500 &&
      err.status !== 408 &&
      err.status !== 429
    ) {
      console.error(
        "[strategy-generation-streaming-runner] Non-transient stream error, re-throwing:",
        err.status,
        err,
      );
      throw err;
    }

    // Any other stream error (network, 500, timeout): emit drafting state and
    // fall back to the reliable forced-tool runner.
    console.error("[strategy-generation-streaming-runner] Stream error, falling back:", err);
    emitter.drafting();
    return runStrategyGenerationV2(anthropic, aiMessages, planStart, planEnd, onTokens, scopeContext, modelId);
  }

  // Drain any text the filter held back waiting for a potential cross-delta split.
  const flushed = filter.flush();
  if (flushed) emitter.thinking(flushed);

  // `finalMessage()` is only called on the success path — if the stream threw,
  // we already returned via the catch block above.
  const finalMessage = await stream.finalMessage();
  if (finalMessage.usage) {
    onTokens(finalMessage.usage.input_tokens, finalMessage.usage.output_tokens);
  }

  // Parse and validate the tool_use block from the completed message.
  const parsed = parseStrategyGenerationToolResponse(finalMessage);
  if (parsed) {
    const validation = validateGeneratedStrategy(parsed);
    if (validation.ok) {
      // Success: translate to the legacy LegacyStrategyPayload shape.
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
      "[strategy-generation-streaming-runner] Validation failed:",
      validation.errors,
    );
  } else {
    console.warn("[strategy-generation-streaming-runner] Tool response unparseable");
  }

  // Validation failed or tool_use missing: signal the UI to show amber "drafting"
  // state, then fall back silently to the forced-tool runner (Approach B).
  emitter.drafting();
  return runStrategyGenerationV2(anthropic, aiMessages, planStart, planEnd, onTokens, scopeContext, modelId);
}

export type { StrategyGenerationResult, LegacyStrategyPayload };
