import { isDeepStrictEqual } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { APIUserAbortError } from "@anthropic-ai/sdk";
import type { ModelClient } from "../ai/provider";
import type { AnyPaceTool, ToolContext } from "./tools/types";
import { isProposedSentinel } from "./tools/types"; // hoisted from private function — see types.ts
import { coreToolNames, allSkillToolNames, STATIC_SKILLS } from "./skills/registry";
import { getAgentAction } from "../../storage";
import { findSchemaViolations } from "./tool-input-check";

function buildCachedSystem(system: string): Anthropic.TextBlockParam[] {
  return [{ type: "text", text: system, cache_control: { type: "ephemeral" } }];
}

function buildCachedTools(tools: Anthropic.Tool[]): Anthropic.Tool[] {
  if (tools.length === 0) return tools;
  // Cache up to the last tool (a single breakpoint covers all tools before it).
  return tools.map((t, i) =>
    i === tools.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t,
  );
}

/** Resolve tool names to Anthropic schemas using the given registry, preserving order. */
export function schemasForToolNames(names: string[], registry: AnyPaceTool[]): Anthropic.Tool[] {
  const out: Anthropic.Tool[] = [];
  for (const name of names) {
    const t = registry.find((x) => x.name === name);
    if (t) {
      out.push({ name: t.name, description: t.description, input_schema: t.inputSchema });
    } else {
      console.warn(`[schemasForToolNames] unknown tool name "${name}" — skipped`);
    }
  }
  return out;
}

/** Lazy mode seeds core-only; legacy mode exposes the full toolset (today). */
export function buildActiveToolNames(opts: { lazyMode: boolean }): string[] {
  // coreToolNames() returns the registry's live static array — spread to a fresh
  // copy so the loop can safely append loaded tools without mutating the registry.
  // allSkillToolNames() already returns a new flatMap array (no copy needed).
  return opts.lazyMode ? [...coreToolNames()] : allSkillToolNames();
}

export type StopWarning = "truncated" | "refused" | "paused";

export type NextStep =
  | { done: true; text: string; warning?: StopWarning }
  | { done: false; toolUses: Array<{ id: string; name: string; input: unknown }> };

export interface RunToolLoopParams {
  client: ModelClient;
  model: string;
  system: string;
  initialMessages: Anthropic.MessageParam[];
  tools: Anthropic.Tool[];
  toolRegistry: AnyPaceTool[];
  /**
   * Registry tools that belong to NO lazy skill but must ALWAYS be offered when
   * present (e.g. the flag-gated tracked-metric tools). In lazy/composio mode the
   * model only sees tools whose name is in `activeToolNames`; these are seeded
   * there (alongside core) so their schemas are derived from `toolRegistry` and
   * the per-iteration gate authorizes them. Empty/omitted in legacy mode (where
   * `params.tools` is forwarded verbatim and already carries their schemas).
   */
  alwaysOnToolNames?: string[];
  ctx: ToolContext;
  maxIterations?: number;
  maxTokensPerCall?: number;
  perCallTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** D6 (2026-05-08): explicit tool_choice. Default "auto" when tools present. */
  toolChoice?: Anthropic.ToolChoice;
  /** Per codex X11: forwarded to messages.create + checked at iteration boundaries. */
  abortSignal?: AbortSignal;
}

export interface ToolCallRecord {
  name: string;
  input: unknown;
  output: unknown;
  error?: string;
  durationMs: number;
}

export interface RunToolLoopResult {
  finalText: string;
  toolCallsExecuted: ToolCallRecord[];
  inputTokens: number;
  outputTokens: number;
  iterations: number;
  stopReason: string;
  hitIterationCap: boolean;
  timedOut: boolean;
  /** D1 (2026-05-08): set when the final stop_reason was max_tokens or refusal. */
  warning?: StopWarning;
  /** Eng review A5: wall-clock duration of the loop. Set on every return path. */
  totalDurationMs: number;
  /** R1: lazy skills loaded this turn (skill names, excludes core). Empty in legacy mode. */
  loadedSkills: string[];
}

const DEFAULT_MAX_ITERATIONS = 8;
const DEFAULT_MAX_TOKENS = 4096;
const DEFAULT_PER_CALL_TIMEOUT_MS = 60_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 180_000;

/** Tools dispatched synchronously in the META tier (run first, always in-snapshot). */
const META_NAMES = new Set(["plan_workflow", "update_step", "load_skill"]);

export const MAX_SKILLS_PER_TURN =
  Number(process.env.PACE_MAX_SKILLS_PER_TURN ?? 6) || 6;

export interface LazyLoopState {
  activeToolNames: string[];   // core-first; loaded skills appended in load order
  loadedSkills: string[];      // lazy skills loaded this turn (excludes core)
}

function isLoadSkillLoaded(out: unknown): out is { status: "loaded"; skills: string[]; toolNames: string[] } {
  return typeof out === "object" && out !== null && (out as any).status === "loaded"
    && Array.isArray((out as any).toolNames);
}

/**
 * Merge a load_skill `loaded` result into loop state. Appends new tool names
 * (deduped) after the existing prefix. Refuses (no eviction) once the per-turn
 * skill ceiling is hit — returns { refused: true } so the loop can surface a
 * "narrow your request" tool_result instead of silently dropping tools (D5).
 */
export function mergeLoadedTools(
  state: LazyLoopState,
  loaded: { skills: string[]; toolNames: string[] },
): { refused: boolean } {
  const newSkills = loaded.skills.filter((s) => !state.loadedSkills.includes(s));
  if (state.loadedSkills.length + newSkills.length > MAX_SKILLS_PER_TURN) {
    return { refused: true };
  }
  state.loadedSkills.push(...newSkills);
  for (const name of loaded.toolNames) {
    if (!state.activeToolNames.includes(name)) state.activeToolNames.push(name);
  }
  return { refused: false };
}

export { isLoadSkillLoaded };

export async function runToolLoop(params: RunToolLoopParams): Promise<RunToolLoopResult> {
  const abortSignal = params.abortSignal ?? params.ctx.abortSignal;
  const perCallTimeoutMs = params.perCallTimeoutMs ?? DEFAULT_PER_CALL_TIMEOUT_MS;

  const state = {
    inputTokens: 0,
    outputTokens: 0,
    iterations: 0,
    toolCallsExecuted: [] as ToolCallRecord[],
    lastStopReason: "unknown" as string,
    startedAt: Date.now(),  // Patch #13 (2026-05-08): cooperative total timeout reference
  };

  const runCore = async (): Promise<RunToolLoopResult> => {
    const baseMaxIterations = params.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    const baseTotalTimeoutMs = params.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
    const events = params.ctx.events;
    // Writes are serial. Reuse a reply only within this turn, including when
    // a handler threw after possibly committing. Never replay approval events.
    const writes: { name: string; input: unknown; result: Anthropic.ToolResultBlockParam }[] = [];
    const messages = [...params.initialMessages];

    // lazyMode is caller-gated: pulse.ts only injects ctx.skillRegistry when PACE_LOAD_SKILL_ENABLED=true.
    // The loop itself is flag-agnostic (no env read here) — keeps it testable and the legacy path inert.
    // R1 lazy mode: true IFF ctx.skillRegistry is provided. Legacy mode = untouched behavior.
    const lazyMode = !!params.ctx.skillRegistry;
    // Always-on, skill-less registry tools (e.g. flag-gated tracked-metric tools).
    // Seed them alongside core so lazy/composio mode offers their schemas AND the
    // per-iteration gate authorizes them — they belong to no skill, so load_skill
    // can never bring them in. Deduped against core. Empty in the flag-off path.
    const alwaysOnExtra = (params.alwaysOnToolNames ?? []).filter(
      (n) => !coreToolNames().includes(n),
    );
    // Core names come from the static skills; the registry is this turn's truth
    // (a tier can leave a core tool out), so only names it holds are seeded.
    const registered = new Set(params.toolRegistry.map((t) => t.name));
    const lazy: LazyLoopState = {
      activeToolNames: lazyMode ? [...coreToolNames(), ...alwaysOnExtra].filter((n) => registered.has(n)) : [],  // [] is never read in legacy
      loadedSkills: [],
    };
    // Legacy → params.tools verbatim (byte-identical to today). Lazy → registry-derived, growing.
    const currentToolSchemas = (): Anthropic.Tool[] =>
      lazyMode ? schemasForToolNames(lazy.activeToolNames, params.toolRegistry) : params.tools;

    // codex X6: workflow turn driven by bus state, not toolCallsExecuted array scan
    const isWorkflowTurn = (): boolean => events?.hasActiveWorkflow() ?? false;
    const effectiveMaxIterations = (): number =>
      isWorkflowTurn() ? Math.max(baseMaxIterations, 20) : baseMaxIterations;
    const effectiveTotalTimeoutMs = (): number =>
      isWorkflowTurn() ? Math.max(baseTotalTimeoutMs, 240_000) : baseTotalTimeoutMs;

    const totalBudgetExhausted = (): boolean =>
      Date.now() - state.startedAt > effectiveTotalTimeoutMs();

    // codex X11 + X19: abort budget check covers req.close AND retry storm AND total time
    const abortBudgetExhausted = (): boolean =>
      (abortSignal?.aborted ?? false) ||
      (events?.shouldAbortForRetryStorm() ?? false) ||
      totalBudgetExhausted();

    const computeDuration = () => Date.now() - state.startedAt;

    const buildTimeoutResult = (): RunToolLoopResult => ({
      finalText: partialReply(state.toolCallsExecuted, abortSignal?.aborted, events?.shouldAbortForRetryStorm()),
      toolCallsExecuted: state.toolCallsExecuted,
      inputTokens: state.inputTokens,
      outputTokens: state.outputTokens,
      iterations: state.iterations,
      stopReason: abortSignal?.aborted ? "aborted" : (events?.shouldAbortForRetryStorm() ? "model_loop_retry" : "timeout"),
      hitIterationCap: false,
      timedOut: !abortSignal?.aborted && !events?.shouldAbortForRetryStorm(),
      totalDurationMs: computeDuration(),
      loadedSkills: lazy.loadedSkills,
    });

    if (abortBudgetExhausted()) return buildTimeoutResult();
    const initialToolsForCall = currentToolSchemas();
    let response = await callWithAbort(
      params.client,
      {
        model: params.model,
        max_tokens: params.maxTokensPerCall ?? DEFAULT_MAX_TOKENS,
        system: buildCachedSystem(params.system),
        messages,
        tools: initialToolsForCall.length > 0 ? buildCachedTools(initialToolsForCall) : undefined,
        tool_choice: initialToolsForCall.length > 0 ? (params.toolChoice ?? { type: "auto" }) : undefined,  // D6
      },
      perCallTimeoutMs,
      abortSignal,
    );
    state.inputTokens += response.usage.input_tokens;
    state.outputTokens += response.usage.output_tokens;
    state.lastStopReason = response.stop_reason ?? "end_turn";

    while (state.iterations < effectiveMaxIterations()) {
      if (abortBudgetExhausted()) {
        return buildTimeoutResult();
      }
      const step = decideNextStep(response);
      if (step.done) {
        return {
          finalText: step.text,
          toolCallsExecuted: state.toolCallsExecuted,
          inputTokens: state.inputTokens,
          outputTokens: state.outputTokens,
          iterations: state.iterations,
          stopReason: state.lastStopReason,
          hitIterationCap: false,
          timedOut: false,
          warning: step.warning,
          totalDurationMs: computeDuration(),
          loadedSkills: lazy.loadedSkills,
        };
      }

      // Tools the model could SEE when it produced this response (lazy mode enforcement).
      // Frozen copy: load_skill merges happen DURING this dispatch and must NOT retroactively
      // authorize a same-response use of a just-loaded tool (codex #2).
      const snapshot = new Set(lazy.activeToolNames);

      // codex X5: 3-tier dispatch — META → PARALLEL → SEQUENTIAL
      const toolEntries = step.toolUses.map((tu) => ({
        tu,
        tool: params.toolRegistry.find((t) => t.name === tu.name) ?? null,
      }));
      const results: Anthropic.ToolResultBlockParam[] = new Array(toolEntries.length);

      const runOne = async (entry: typeof toolEntries[number], idx: number): Promise<void> => {
        const { tu, tool } = entry;
        const startedAt = Date.now();
        events?.onToolStarted({ name: tu.name, toolUseId: tu.id });
        // Reject before the handler runs: the model gets an is_error tool_result and self-corrects.
        const reject = (msg: string, logged = msg) => {
          state.toolCallsExecuted.push({ name: tu.name, input: tu.input, output: null, error: logged, durationMs: 0 });
          results[idx] = { type: "tool_result" as const, tool_use_id: tu.id, content: JSON.stringify({ error: msg }), is_error: true };
          events?.onToolCompleted({ name: tu.name, toolUseId: tu.id, durationMs: 0, ok: false });
        };
        if (!tool) return reject(`tool "${tu.name}" not registered`, "tool not found");
        // R1 lazy mode enforcement (codex #2): a tool can only execute if it was in
        // activeToolNames when the model produced THIS response (snapshot taken above).
        // META tools (load_skill, plan_workflow, update_step) are exempt — they are always
        // safe to run and load_skill itself is the mechanism that expands the snapshot.
        // `snapshot` was frozen at the top of THIS iteration (before dispatch); load_skill
        // merges during this same dispatch do NOT retroactively authorize a tool here (codex #2).
        if (lazyMode && !META_NAMES.has(tu.name) && !snapshot.has(tu.name)) {
          // STATIC_SKILLS (not ctx.skillRegistry) so we can name the owning skill even if it's
          // gated/unavailable for this workspace. Error-path only — not perf-sensitive.
          const owner = STATIC_SKILLS.find((s) => s.toolNames.includes(tu.name))?.name ?? "a skill";
          return reject(`"${tu.name}" belongs to skill '${owner}', which isn't loaded, call load_skill(['${owner}']) first.`);
        }
        // Schema gate: only 4 of ~30 tools validate their own input; the rest trusted the
        // model raw. One check here covers every static and Composio-derived tool.
        const violations = findSchemaViolations(tool.inputSchema, tu.input);
        if (violations.length > 0) {
          return reject(`Input for "${tu.name}" did not match its schema: ${violations.join("; ")}. Fix the input and call the tool again.`);
        }
        const write = tool.parallelSafe === false && !META_NAMES.has(tu.name);
        if (write) {
          const prior = writes.find(w => w.name === tu.name && isDeepStrictEqual(w.input, tu.input));
          if (prior) {
            results[idx] = { ...prior.result, tool_use_id: tu.id };
            events?.onToolCompleted({ name: tu.name, toolUseId: tu.id, durationMs: 0, ok: !prior.result.is_error });
            return;
          }
        }
        try {
          const output = await tool.handler(tu.input, params.ctx);
          const durationMs = Date.now() - startedAt;
          state.toolCallsExecuted.push({ name: tu.name, input: tu.input, output, durationMs });
          results[idx] = { type: "tool_result" as const, tool_use_id: tu.id, content: JSON.stringify(output) };
          events?.onToolCompleted({ name: tu.name, toolUseId: tu.id, durationMs, ok: true });
          // codex X8: detect ProposedSentinel in tool result → fire event mid-loop.
          // Card-bridge (Task 1): enrich the proposed_action event with the full action so
          // the client can render the in-chat approval card (needs actionType + actionPayload
          // + expiresAt). Discrete pooled read AFTER tool.handler resolved (output already in
          // hand) → never held across the model/Composio call, never in a transaction
          // (PR #105 IRON RULE). A null OR throwing getAgentAction (transient DB error; the
          // action was already persisted) falls back to the thin event so the stream never breaks.
          if (isProposedSentinel(output)) {
            let enriched:
              | { actionType: string; actionPayload: Record<string, unknown>; expiresAt: string; linked: boolean }
              | undefined;
            try {
              const aa = await getAgentAction(output.agentActionId);
              if (aa) {
                enriched = {
                  actionType: aa.actionType,
                  actionPayload: (aa.actionPayload ?? {}) as Record<string, unknown>,
                  expiresAt: new Date(aa.expiresAt).toISOString(),
                  linked: Boolean(aa.linkedInitiativeId || aa.linkedKeyResultId),
                };
              }
            } catch {
              // fall back to thin event
            }
            events?.onProposedAction({
              agentActionId: output.agentActionId,
              summary: output.summary,
              kind: tu.name,
              ...(enriched ?? {}),
            });
          }
          // R1: load_skill is META so it runs first (synchronously, in submission order).
          // Merging here expands lazy.activeToolNames BEFORE the NEXT model call so the
          // model can see and call the newly-loaded tools. On ceiling-refusal, overwrite
          // the tool_result so the model stops requesting more skills this turn.
          if (isLoadSkillLoaded(output)) {
            const { refused } = mergeLoadedTools(lazy, output);
            if (refused) {
              results[idx] = { type: "tool_result", tool_use_id: tu.id,
                content: JSON.stringify({ status: "unavailable",
                  summary: `Too many skills this turn (max ${MAX_SKILLS_PER_TURN}). Narrow the request.` }) };
            }
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const durationMs = Date.now() - startedAt;
          state.toolCallsExecuted.push({ name: tu.name, input: tu.input, output: null, error: errMsg, durationMs });
          results[idx] = { type: "tool_result" as const, tool_use_id: tu.id, content: JSON.stringify({ error: errMsg }), is_error: true };
          events?.onToolCompleted({ name: tu.name, toolUseId: tu.id, durationMs, ok: false });
        }
        if (write) writes.push({ name: tu.name, input: tu.input, result: results[idx] });
      };

      // Sort indices into tiers
      const metaIdxs: number[] = [];
      const parallelIdxs: number[] = [];
      const sequentialIdxs: number[] = [];
      toolEntries.forEach((e, i) => {
        if (META_NAMES.has(e.tu.name)) metaIdxs.push(i);
        else if (e.tool?.parallelSafe ?? true) parallelIdxs.push(i);
        else sequentialIdxs.push(i);
      });

      // META: synchronous, in submission order
      for (const i of metaIdxs) {
        if (abortBudgetExhausted()) return buildTimeoutResult();
        await runOne(toolEntries[i], i);
      }
      // PARALLEL: concurrent
      if (abortBudgetExhausted()) return buildTimeoutResult();
      await Promise.all(parallelIdxs.map((i) => runOne(toolEntries[i], i)));
      // SEQUENTIAL: in submission order
      for (const i of sequentialIdxs) {
        if (abortBudgetExhausted()) return buildTimeoutResult();
        await runOne(toolEntries[i], i);
      }

      messages.push({ role: "assistant", content: response.content });
      messages.push({ role: "user", content: results });
      state.iterations++;

      if (abortBudgetExhausted()) {
        return buildTimeoutResult();
      }

      const loopToolsForCall = currentToolSchemas();
      response = await callWithAbort(
        params.client,
        {
          model: params.model,
          max_tokens: params.maxTokensPerCall ?? DEFAULT_MAX_TOKENS,
          system: buildCachedSystem(params.system),
          messages,
          tools: loopToolsForCall.length > 0 ? buildCachedTools(loopToolsForCall) : undefined,
          tool_choice: loopToolsForCall.length > 0 ? (params.toolChoice ?? { type: "auto" }) : undefined,  // D6
        },
        perCallTimeoutMs,
        abortSignal,
      );
      state.inputTokens += response.usage.input_tokens;
      state.outputTokens += response.usage.output_tokens;
      state.lastStopReason = response.stop_reason ?? "end_turn";
    }

    // Iteration cap
    const lastStep = decideNextStep(response);
    const lastText = lastStep.done
      ? lastStep.text
      : `I hit my tool-call limit. ${summarizePartial(state.toolCallsExecuted)}`;

    return {
      finalText: lastText,
      toolCallsExecuted: state.toolCallsExecuted,
      inputTokens: state.inputTokens,
      outputTokens: state.outputTokens,
      iterations: state.iterations,
      stopReason: state.lastStopReason,
      hitIterationCap: !lastStep.done,
      timedOut: false,
      warning: lastStep.done ? lastStep.warning : undefined,  // D1: pass through if final response had warning
      totalDurationMs: computeDuration(),
      loadedSkills: lazy.loadedSkills,
    };
  };

  // Patch #13 (2026-05-08, Codex HIGH): Total timeout is COOPERATIVE — it
  // only fires at iteration boundaries, never abandoning an in-flight tool.
  // Old design used Promise.race which could let create_okr commit AFTER the
  // user got a timeout response. Per-call AbortController (D8) handles
  // individual API hangs; cooperative check below handles total wall-clock.
  // See `runCore` body above for the `Date.now() - state.startedAt > totalTimeoutMs`
  // checks at iteration boundaries.
  try {
    return await runCore();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const aborted = abortSignal?.aborted;
    const isTimeout = !aborted && /timeout|timed out/i.test(errMsg);

    return {
      finalText: aborted || isTimeout
        ? partialReply(state.toolCallsExecuted, aborted)
        : errMsg.startsWith("openai-compat: unparseable tool arguments")
          ? `The model returned an error with unparseable tool arguments. ${summarizePartial(state.toolCallsExecuted)}`
          : `An error stopped this request. ${summarizePartial(state.toolCallsExecuted)}`,
      toolCallsExecuted: state.toolCallsExecuted,
      inputTokens: state.inputTokens,
      outputTokens: state.outputTokens,
      iterations: state.iterations,
      stopReason: aborted ? "aborted" : isTimeout ? "timeout" : "api_error",
      hitIterationCap: false,
      timedOut: isTimeout,
      totalDurationMs: Date.now() - state.startedAt,
      loadedSkills: [], // lazy is scoped to runCore; on an unexpected throw we can't report partial loads (acceptable — debug-only signal)
    };
  }
}

function partialReply(calls: ToolCallRecord[], aborted = false, retry = false): string {
  const reason = aborted ? "I stopped as requested." : retry ? "I stopped after repeated attempts." : "I took too long to finish this request.";
  return `${reason} ${summarizePartial(calls)}`;
}

function summarizePartial(calls: ToolCallRecord[]): string {
  if (!calls.length) return "I didn't run any tools.";
  const pending: string[] = [], uncertain: string[] = [], returned: string[] = [];
  for (const call of calls) {
    const name = call.name.replaceAll("_", " ");
    const output = call.output as { status?: string; ok?: boolean } | null;
    if (isProposedSentinel(output)) pending.push(name);
    else if (call.error || !output || output.ok === false || (output.status && output.status !== "ok")) uncertain.push(name);
    else returned.push(name);
  }
  return [
    returned.length && `I received results for ${returned.join(", ")}.`,
    pending.length && `Waiting for approval on ${pending.join(", ")}.`,
    uncertain.length && `I couldn't confirm the outcome of ${uncertain.join(", ")}. Check before retrying.`,
  ].filter(Boolean).join(" ");
}

// D8 (2026-05-08): per-call timeout via AbortController. Anthropic SDK 0.72.1
// supports `signal: AbortSignal` natively — when our timer fires, controller.abort()
// cancels the in-flight fetch immediately. No dangling connections.
// codex X11 (2026-05-17): an optional externalSignal merges req.on("close")
// into the same controller so the in-flight API call cancels when the SSE
// client disconnects.
async function callWithAbort(
  client: ModelClient,
  params: Anthropic.MessageCreateParamsNonStreaming,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Anthropic.Message> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await client.messages.create(params, { signal: controller.signal });
  } catch (err) {
    const abortedByUs =
      controller.signal.aborted ||
      (err as any)?.name === "AbortError" ||
      (err as any)?.code === "ERR_CANCELED" ||
      err instanceof APIUserAbortError;
    if (abortedByUs) {
      if (externalSignal?.aborted) {
        throw new Error("aborted by external signal");
      }
      throw new Error(`Anthropic API call timed out (${timeoutMs}ms)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
  }
}

export function decideNextStep(response: Anthropic.Message): NextStep {
  // Only tool_use is a clean continuation signal in non-streaming flows.
  if (response.stop_reason === "tool_use") {
    const toolUses = response.content
      .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
      .map((b) => ({ id: b.id, name: b.name, input: b.input }));
    return { done: false, toolUses };
  }
  // pause_turn (D10, 2026-05-08): in non-streaming flows like ours, pause_turn
  // semantics are ambiguous (outside-voice review flagged that it may be a
  // streaming-resume signal). Until Phase 4 evaluates streaming, treat it as
  // a logged 'paused' warning + done. The route handler will surface it.
  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const warning: StopWarning | undefined =
    response.stop_reason === "max_tokens" ? "truncated" :
    response.stop_reason === "refusal" ? "refused" :
    response.stop_reason === "pause_turn" ? "paused" :
    undefined;
  return { done: true, text, warning };
}
