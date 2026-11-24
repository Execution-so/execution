// OpenAI-compatible adapter (Pivot T7). Translates the app's internal dialect
// (Anthropic Messages shape) to /v1/chat/completions, which vLLM, Ollama,
// OpenRouter, DeepSeek, and BYOK-OpenAI all speak. messages.create only -
// streaming/thinking callers must stay on provider === "anthropic".
import OpenAI from "openai";
import type Anthropic from "@anthropic-ai/sdk";
import type { ModelClient } from "./provider";
import { stripFence } from "./strip-fence"; // eng-review 3A: the ONE shared copy

type OaMessage = Record<string, unknown>;

function flattenSystem(system: Anthropic.MessageCreateParamsNonStreaming["system"]): string | null {
  if (!system) return null;
  if (typeof system === "string") return system;
  return system.map((b) => ("text" in b ? b.text : "")).join("\n");
}

function contentToText(c: unknown): string {
  if (typeof c === "string") return c;
  return JSON.stringify(c ?? "");
}

function translateMessages(params: Anthropic.MessageCreateParamsNonStreaming): OaMessage[] {
  const out: OaMessage[] = [];
  const sys = flattenSystem(params.system);
  if (sys) out.push({ role: "system", content: sys });

  for (const m of params.messages) {
    if (typeof m.content === "string") {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      const text = m.content.filter((b) => b.type === "text").map((b: any) => b.text).join("");
      const toolCalls = m.content
        .filter((b): b is Anthropic.ToolUseBlockParam => b.type === "tool_use")
        .map((b) => ({
          id: b.id, type: "function" as const,
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
        }));
      const msg: OaMessage = { role: "assistant", content: text || null };
      if (toolCalls.length > 0) msg.tool_calls = toolCalls;
      out.push(msg);
      continue;
    }
    // user message: tool_result blocks become role:"tool" messages, which MUST
    // directly follow the assistant tool_calls turn - emit them before any text.
    const toolResults = m.content.filter((b): b is Anthropic.ToolResultBlockParam => b.type === "tool_result");
    for (const tr of toolResults) {
      const text = contentToText(tr.content);
      out.push({
        role: "tool", tool_call_id: tr.tool_use_id,
        content: tr.is_error ? `[tool_error] ${text}` : text,
      });
    }
    const userText = m.content.filter((b) => b.type === "text").map((b: any) => b.text).join("");
    if (userText) out.push({ role: "user", content: userText });
  }
  return out;
}

function translateTools(tools: Anthropic.MessageCreateParamsNonStreaming["tools"]) {
  if (!tools || tools.length === 0) return undefined;
  return tools.map((t: any) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.input_schema },
  })); // cache_control never copied - no equivalent, harmless to drop
}

function translateToolChoice(tc: Anthropic.MessageCreateParamsNonStreaming["tool_choice"]) {
  if (!tc) return undefined;
  if (tc.type === "auto") return "auto" as const;
  if (tc.type === "any") return "required" as const;
  if (tc.type === "none") return "none" as const;
  if (tc.type === "tool") return { type: "function" as const, function: { name: tc.name } };
  return undefined;
}

const FINISH_TO_STOP: Record<string, Anthropic.Message["stop_reason"]> = {
  stop: "end_turn",
  tool_calls: "tool_use",
  length: "max_tokens",
  content_filter: "refusal",
};

/** Per-role reasoning knob. "off" disables hidden thinking; the rest are
 *  OpenRouter's unified effort levels (docs/guides/best-practices/reasoning-tokens).
 *  Reasoning tokens share max_completion_tokens with the visible answer, so a
 *  reasoning-by-default model (deepseek-v4-flash, 2026-08-24) can spend the whole
 *  interface budget thinking and return nothing. Unset = the key is NOT sent, so
 *  servers that reject unknown params (OpenAI proper) see today's bytes. */
export const REASONING_SETTINGS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningSetting = (typeof REASONING_SETTINGS)[number];

/** Read one AI_*_REASONING env var. Unset/empty = undefined (send nothing).
 *  Anything else must be a known setting - a typo that silently sends nothing is
 *  the exact failure this knob exists to end (a reasoning model judged on our
 *  budget again), so it THROWS with the var name and the accepted values. */
export function parseReasoningSetting(envName: string): ReasoningSetting | undefined {
  const raw = process.env[envName]?.trim();
  if (!raw) return undefined;
  if ((REASONING_SETTINGS as readonly string[]).includes(raw)) return raw as ReasoningSetting;
  throw new Error(
    `${envName}="${raw}" is not a reasoning setting - use one of ${REASONING_SETTINGS.join(", ")}, or unset it to send no reasoning param`,
  );
}

export class OpenAICompatClient implements ModelClient {
  private oa: OpenAI;
  private legacyMaxTokens: boolean;
  private reasoning?: ReasoningSetting;

  constructor(opts: { apiKey: string; baseUrl?: string; legacyMaxTokens?: boolean; reasoning?: ReasoningSetting }) {
    // openai SDK: 2 retries by default - replaces the Anthropic SDK's silent retries.
    this.oa = new OpenAI({ apiKey: opts.apiKey, baseURL: opts.baseUrl });
    // eng-review 1A: chat.completions deprecated max_tokens for max_completion_tokens
    // (newer OpenAI models REJECT the old name; vLLM/OpenRouter accept both). The flag
    // exists for pre-deprecation self-hosted servers only.
    this.legacyMaxTokens = opts.legacyMaxTokens ?? false;
    this.reasoning = opts.reasoning;
  }

  messages = {
    create: async (
      params: Anthropic.MessageCreateParamsNonStreaming,
      opts?: { signal?: AbortSignal },
    ): Promise<Anthropic.Message> => {
      const response = await this.oa.chat.completions.create(
        {
          model: params.model,
          ...(this.legacyMaxTokens
            ? { max_tokens: params.max_tokens }
            : { max_completion_tokens: params.max_tokens }),
          messages: translateMessages(params) as any,
          tools: translateTools(params.tools) as any,
          tool_choice: translateToolChoice(params.tool_choice) as any,
          // ponytail: OpenRouter's unified `reasoning` object only. Other dialects
          // (OpenAI `reasoning_effort`, vLLM chat_template_kwargs) are not sent -
          // add a dialect switch here if a non-OpenRouter endpoint ever needs the knob.
          ...(this.reasoning === undefined
            ? {}
            : { reasoning: this.reasoning === "off" ? { enabled: false } : { effort: this.reasoning } }),
        } as any,
        { signal: opts?.signal },
      );

      const choice = response.choices?.[0];
      if (!choice) throw new Error("openai-compat: provider returned no choices");

      const content: Anthropic.ContentBlock[] = [];
      if (choice.message?.content) {
        content.push({ type: "text", text: choice.message.content, citations: null } as any);
      }
      const toolCalls = choice.message?.tool_calls ?? [];
      for (const tc of toolCalls) {
        let input: unknown;
        try {
          input = JSON.parse(stripFence(tc.function?.arguments ?? "{}"));
        } catch (parseErr) {
          // Truncation is OUR ceiling cutting a well-formed call in half, not the
          // provider emitting garbage, and the two need opposite fixes (raise
          // max_tokens vs. distrust the model). The stop_reason block below
          // already encodes that distinction and its comment promises callers a
          // "max_tokens" signal - but this throw fires first and destroys it, so
          // the promise was unkeepable. Drop the half-formed call instead and let
          // stop_reason surface the truncation: tool-loop.ts maps it to
          // "truncated" and strategy-generation-runner.ts retries on a missing
          // tool block, both of which beat an exception that kills the caller.
          if (choice.finish_reason === "length") continue;
          // Genuinely malformed by the provider's own account. Carry the parse
          // error, the payload SIZE and its TAIL - an opaque message here sent
          // the 2026-08-21 qualification chasing a truncation that wasn't one.
          // The tail matters more than the head: that is where a cut-off string
          // or an unclosed bracket shows, and a head slice just reproduces the
          // truncation you are trying to diagnose.
          const raw = String(tc.function?.arguments ?? "");
          throw new Error(
            `openai-compat: unparseable tool arguments for "${tc.function?.name}" ` +
              `(model ${params.model}, finish_reason=${choice.finish_reason}, ${raw.length} chars): ` +
              `${(parseErr as Error).message} | tail: ${JSON.stringify(raw.slice(-160))}`,
          );
        }
        content.push({ type: "tool_use", id: tc.id, name: tc.function.name, input } as any);
      }

      const usage = response.usage;
      if (!usage) {
        // Silent-under-billing guard (eng-review test pass): zeros are recorded, but LOUDLY.
        console.warn(`[openai-compat] provider returned no usage for model ${params.model} - tokens recorded as 0`);
      }
      // Reasoning burn: the cap was hit with NOTHING visible - the budget went to
      // hidden thinking. Raising max_tokens is the wrong reflex here (memory:
      // openrouter-reasoning-tokens-share-max-tokens); the fix is the reasoning knob.
      const reasoningTokens = (usage as any)?.completion_tokens_details?.reasoning_tokens;
      if (choice.finish_reason === "length" && !choice.message?.content && toolCalls.length === 0 && reasoningTokens > 0) {
        console.warn(
          `[openai-compat] reasoning burn on model ${params.model}: hit max_completion_tokens=${params.max_tokens} with empty content, ` +
            `reasoning_tokens=${reasoningTokens} - set the role's AI_*_REASONING knob (off / an effort level), do not raise the ceiling`,
        );
      }

      // eng-review Important 1 (round 2): precedence for stop_reason.
      // "length" and "content_filter" are statements about response INTEGRITY
      // (truncated / blocked) and always outrank a populated tool_calls array -
      // a truncated tool call must still surface as "max_tokens", not "tool_use",
      // or the loop either mis-parses it as an api_error (losing the truncation
      // warning) or silently treats a half-formed call as complete. Everything
      // else ("stop", an unrecognized label, or no label) is purely informational,
      // so a populated tool_calls array wins there - a server reporting
      // finish_reason:"stop" alongside tool_calls must still surface as tool_use.
      let stopReason: Anthropic.Message["stop_reason"];
      if (choice.finish_reason === "length" || choice.finish_reason === "content_filter") {
        stopReason = FINISH_TO_STOP[choice.finish_reason];
      } else if (toolCalls.length > 0) {
        stopReason = "tool_use";
        if (choice.finish_reason && !FINISH_TO_STOP[choice.finish_reason]) {
          // Unrecognized label, but tool_calls are present and trustworthy - not the
          // "no signal at all" case above, so same warn treatment: loud, not silent.
          console.warn(`[openai-compat] unrecognized finish_reason "${choice.finish_reason}" alongside tool_calls for model ${params.model} - trusting tool_calls, stop_reason=tool_use`);
        }
      } else {
        const mapped = FINISH_TO_STOP[choice.finish_reason];
        if (mapped) {
          stopReason = mapped;
        } else {
          stopReason = "end_turn";
          if (choice.finish_reason) {
            // Same silent-degradation class as the missing-usage guard above.
            console.warn(`[openai-compat] unrecognized finish_reason "${choice.finish_reason}" for model ${params.model} - defaulting to end_turn`);
          }
        }
      }

      return {
        id: response.id ?? "openai-compat",
        type: "message",
        role: "assistant",
        model: response.model ?? params.model,
        content,
        stop_reason: stopReason,
        stop_sequence: null,
        usage: {
          input_tokens: usage?.prompt_tokens ?? 0,
          output_tokens: usage?.completion_tokens ?? 0,
          cache_creation: null,
          cache_creation_input_tokens: null,
          cache_read_input_tokens: null,
          server_tool_use: null,
          service_tier: null,
        },
      } as Anthropic.Message;
    },
  };
}
