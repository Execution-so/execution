// server/lib/onboarding/metric-resolver.ts
//
// resolveMetric — agentic, best-effort read of a single metric from a connected
// tool via Composio. Two LLM phases bracket one raw Composio execute:
//
//   phase1  (LLM)  → picks a Composio action + args from the candidate set
//   execute (raw)  → tools.execute(...) — RAW envelope kept (not runComposioRead)
//   phase2  (LLM)  → points to a scalar PATH in the (redacted) response
//   guard   (code) → extracts the scalar at that path + validates vs the contract
//
// The model NEVER emits the number — it only names a path, and a code guard reads
// the value. resolveMetric NEVER throws: every failure path returns
// { ok: false, reason }.
//
// The EXPORTED resolveMetric takes injected `deps` (candidateActions / phase1 /
// phase2 / deadlineMs) so the unit tests never hit the network. The real
// Anthropic-calling defaultPhase1/defaultPhase2 live in this file (forced
// tool_use, max_tokens>=4096, stop_reason check) and are wired as the real deps
// by the engine (Task 6). They are intentionally unused by the unit tests; a
// future EVAL gate exercises them live.

import type Anthropic from "@anthropic-ai/sdk";
import { getModelClient } from "../ai/provider";
import { stripFence } from "../ai/strip-fence";
import { executeComposioRaw } from "../../edition-apps";
import {
  extractScalarAtPath,
  validateContract,
  type MetricReadContract,
  type PointerReport,
} from "./metric-guard";

export const RESOLVER_VERSION = "v1";

export type GapReason =
  | "auth"
  | "scope"
  | "not_found"
  | "ambiguous"
  | "unsupported"
  | "execution_error"
  | "timeout"
  | "low_confidence"
  | "non_scalar"
  | "wrong_value";

export interface MetricProvenance {
  tool: string;
  composioActionName: string;
  argumentsJson: string;
  responsePath: string;
  valueType: string;
  resolverVersion: string;
  origin: "agentic";
}

export interface ResolverUsage {
  promptTokens: number;
  completionTokens: number;
}

export type MetricResolution =
  | {
      ok: true;
      value: number;
      unit: string;
      confidence: "validated" | "provisional";
      provenance: MetricProvenance;
      usage: ResolverUsage;
    }
  | { ok: false; reason: GapReason; usage: ResolverUsage };

export interface CandidateAction {
  name: string;
  paramsSchema?: unknown;
}

export interface ResolverDeps {
  candidateActions: CandidateAction[];
  /**
   * Picks a Composio action (from the candidate set) and args for it. On a repair
   * retry the caller passes a `repairError` describing the missing required args.
   */
  phase1(args: {
    tool: string;
    contract: MetricReadContract;
    candidateActions: CandidateAction[];
    repairError?: string;
    // Optional (eng-review 7A): threaded through by resolveMetric below so
    // defaultPhase1 can resolve a workspace-scoped model client (BYOK/sovereign
    // keys) instead of pinning to the platform key. Optional so metric-resolver.eval.ts's
    // direct defaultPhase1/2 calls (which predate this field) keep typechecking.
    workspaceId?: string;
  }): Promise<{ composioActionName: string; arguments: Record<string, unknown>; usage?: ResolverUsage }>;
  /**
   * Points to a scalar PATH inside the (redacted) execute response. NEVER returns
   * the number itself — only the path + what it claims to measure.
   */
  phase2(args: {
    tool: string;
    contract: MetricReadContract;
    composioActionName: string;
    redactedData: unknown;
    workspaceId?: string;
  }): Promise<PointerReport & { usage?: ResolverUsage }>;
  deadlineMs: number;
}

// --------------------------------------------------------------------------
// Redaction + size-cap of the raw execute payload BEFORE it is shown to phase2.
// Only phase2 sees this. Drops top-level secret-ish keys, truncates long strings
// and long arrays so the prompt stays bounded and credentials never leak.
// --------------------------------------------------------------------------

// Implementation lives in `server/lib/redact.ts` — shared with the request
// logger. Imported for local use and re-exported so existing importers
// (metric-resolver.eval.ts) keep working unchanged.
import { redactAndCap } from "../redact";
export { redactAndCap };

// --------------------------------------------------------------------------
// Minimal required-arg presence check. NOT a full JSON-schema engine — only
// looks at paramsSchema.required (a string[]) and confirms each key exists in
// the chosen args. Dormant for candidates without a paramsSchema.
// --------------------------------------------------------------------------

function missingRequiredArgs(
  paramsSchema: unknown,
  args: Record<string, unknown>,
): string[] {
  if (!paramsSchema || typeof paramsSchema !== "object") return [];
  const required = (paramsSchema as { required?: unknown }).required;
  if (!Array.isArray(required)) return [];
  return required.filter(
    (k): k is string => typeof k === "string" && !(k in args),
  );
}

// --------------------------------------------------------------------------
// Envelope classification for a raw Composio execute result (successful=false).
// --------------------------------------------------------------------------

function classifyFailure(result: any): "scope" | "execution_error" {
  const statusCode = result?.data?.status_code;
  const message = String(result?.data?.message ?? "");
  if (statusCode === 403 || /permission_denied|does not have access/i.test(message)) {
    return "scope";
  }
  return "execution_error";
}

// --------------------------------------------------------------------------
// resolveMetric — the core resolver. Never throws.
// --------------------------------------------------------------------------

/** Sum two ResolverUsage objects, treating undefined gracefully. */
function addUsage(a: ResolverUsage, b?: ResolverUsage): ResolverUsage {
  return {
    promptTokens: a.promptTokens + (b?.promptTokens ?? 0),
    completionTokens: a.completionTokens + (b?.completionTokens ?? 0),
  };
}

const ZERO_USAGE: ResolverUsage = { promptTokens: 0, completionTokens: 0 };

export async function resolveMetric(
  workspaceId: string,
  tool: string,
  contract: MetricReadContract,
  deps: ResolverDeps,
): Promise<MetricResolution> {
  // Accumulates usage across every phase call made during this resolution.
  let usage: ResolverUsage = { ...ZERO_USAGE };

  try {
    // 1. No candidate actions → not_found. No model calls.
    if (!deps.candidateActions || deps.candidateActions.length === 0) {
      return { ok: false, reason: "not_found", usage };
    }
    const candidateNames = new Set(deps.candidateActions.map((a) => a.name));

    // 2. phase1 — pick an action + args. Reject anything outside the candidate set.
    let pick = await deps.phase1({
      tool,
      contract,
      candidateActions: deps.candidateActions,
      workspaceId,
    });
    usage = addUsage(usage, pick.usage);
    if (!candidateNames.has(pick.composioActionName)) {
      return { ok: false, reason: "unsupported", usage };
    }

    // 2b. Arg schema-validate + ONE repair retry (dormant without a paramsSchema).
    let chosen = deps.candidateActions.find((a) => a.name === pick.composioActionName);
    let missing = missingRequiredArgs(chosen?.paramsSchema, pick.arguments);
    if (missing.length > 0) {
      const repairPick = await deps.phase1({
        tool,
        contract,
        candidateActions: deps.candidateActions,
        repairError: `Missing required arguments: ${missing.join(", ")}`,
        workspaceId,
      });
      usage = addUsage(usage, repairPick.usage);
      pick = repairPick;
      if (!candidateNames.has(pick.composioActionName)) {
        return { ok: false, reason: "unsupported", usage };
      }
      chosen = deps.candidateActions.find((a) => a.name === pick.composioActionName);
      missing = missingRequiredArgs(chosen?.paramsSchema, pick.arguments);
      if (missing.length > 0) {
        return { ok: false, reason: "unsupported", usage };
      }
    }

    // 3. Raw Composio execute, racing the deadline. RAW envelope kept on purpose.
    // The execute promise is wrapped so its rejection settles the race branch
    // (never a dangling unhandled rejection) and is classified by the catch.
    // Sentinel-wrap so the execute settles the race with a tagged value instead
    // of an unobserved rejection (which a runner flags as unhandled): on reject
    // it resolves to { error }; on a deadline win the still-pending exec already
    // carries a handler, so it never dangles.
    const TIMEOUT = Symbol("timeout");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const execPromise = Promise.resolve()
      .then(() =>
        executeComposioRaw(workspaceId, pick.composioActionName, pick.arguments),
      )
      .then(
        (data) => ({ kind: "ok" as const, data }),
        (err: unknown) => ({ kind: "error" as const, err }),
      );
    const timeoutPromise = new Promise<typeof TIMEOUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMEOUT), Math.max(0, deps.deadlineMs));
    });

    let raced: { kind: "ok"; data: any } | { kind: "error"; err: unknown } | typeof TIMEOUT;
    try {
      raced = await Promise.race([execPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (raced === TIMEOUT) {
      return { ok: false, reason: "timeout", usage };
    }
    if (raced.kind === "error") {
      return { ok: false, reason: "execution_error", usage };
    }
    const result: any = raced.data;

    if (result?.successful === false) {
      return { ok: false, reason: classifyFailure(result), usage };
    }

    // 4. Redact + size-cap before phase2 (only phase2 sees this).
    const redactedData = redactAndCap(result?.data);

    // 5. phase2 — point to a scalar path; guard extracts the value from result.data.
    const report = await deps.phase2({
      tool,
      contract,
      composioActionName: pick.composioActionName,
      redactedData,
      workspaceId,
    });
    usage = addUsage(usage, report.usage);

    const value = extractScalarAtPath(result?.data, report.responsePath);
    if (value === null) {
      return { ok: false, reason: "non_scalar", usage };
    }

    // 6. Validate vs the contract → confidence / gap.
    const verdict = validateContract(value, report, contract);
    if (typeof verdict === "object") {
      return { ok: false, reason: verdict.gap, usage };
    }

    return {
      ok: true,
      value,
      unit: contract.expectedUnit,
      confidence: verdict,
      usage,
      provenance: {
        tool,
        composioActionName: pick.composioActionName,
        argumentsJson: JSON.stringify(pick.arguments),
        responsePath: report.responsePath,
        valueType: "number",
        resolverVersion: RESOLVER_VERSION,
        origin: "agentic",
      },
    };
  } catch {
    // Belt-and-suspenders: resolveMetric must never throw.
    return { ok: false, reason: "execution_error", usage };
  }
}

// ==========================================================================
// Real Anthropic-calling deps. NOT exercised by the unit tests (a future EVAL
// gate runs them live). Task 6 wires defaultPhase1/defaultPhase2 as the real
// deps. Forced tool_use both phases, max_tokens>=4096, stop_reason checked.
// ==========================================================================

const FORCED_MAX_TOKENS = 4096;

const PHASE1_TOOL = {
  name: "pick_metric_action",
  description:
    "Pick exactly one Composio action (from the candidate list) and the arguments to call it with, in order to read the requested metric.",
  input_schema: {
    type: "object",
    properties: {
      composioActionName: {
        type: "string",
        description: "The exact action name, copied verbatim from the candidate list.",
      },
      arguments: {
        type: "object",
        description: "Arguments object to pass to the action.",
      },
    },
    required: ["composioActionName", "arguments"],
  },
} as const;

const PHASE2_TOOL = {
  name: "point_to_scalar",
  description:
    "Point to the dotted/bracketed PATH of the single scalar number in the response that measures the metric. NEVER emit the number itself — only the path.",
  input_schema: {
    type: "object",
    properties: {
      responsePath: {
        type: "string",
        description:
          "Dotted/bracketed path to the scalar, e.g. 'results[0][0]' or 'data.count'.",
      },
      measuresMetric: {
        type: "boolean",
        description: "True only if the value at this path actually measures the requested metric.",
      },
      unit: { type: "string", description: "Unit of the value if determinable (count/usd/percent)." },
      aggregation: {
        type: "string",
        description: "Aggregation if determinable (current/rolling/sum/avg).",
      },
      window: { type: "string", description: "Time window if determinable, e.g. '7d'." },
    },
    required: ["responsePath", "measuresMetric"],
  },
} as const;

/**
 * Extract the forced tool_use input. Returns null if the model was truncated
 * (stop_reason === "max_tokens") or produced no tool_use block — the input would
 * be partial and must not be trusted.
 */
function extractToolInput(
  response: Anthropic.Message,
  toolName: string,
): Record<string, unknown> | null {
  if (response.stop_reason === "max_tokens") return null;
  const block = response.content.find(
    (c): c is Anthropic.ToolUseBlock => c.type === "tool_use" && c.name === toolName,
  );
  if (!block) return null;
  // Forced tool_use returns structured input directly; defensive parse if a
  // model ever hands back a JSON string.
  if (typeof block.input === "string") {
    try {
      return JSON.parse(stripFence(block.input)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return (block.input as Record<string, unknown>) ?? null;
}

export async function defaultPhase1(args: {
  tool: string;
  contract: MetricReadContract;
  candidateActions: CandidateAction[];
  repairError?: string;
  workspaceId?: string;
}): Promise<{ composioActionName: string; arguments: Record<string, unknown>; usage?: ResolverUsage }> {
  const { client: anthropic, modelId } = await getModelClient("engine", { workspaceId: args.workspaceId });
  const system =
    "You read product/business metrics from connected tools via Composio. " +
    "Choose exactly one action from the candidate list and the arguments to read the metric. " +
    "Copy the action name verbatim from the list.";
  const repair = args.repairError ? `\n\nPrevious attempt failed: ${args.repairError}. Fix the arguments.` : "";
  const userText = JSON.stringify({
    tool: args.tool,
    metric: args.contract,
    candidateActions: args.candidateActions.map((a) => a.name),
  });

  const response = await anthropic.messages.create({
    model: modelId,
    max_tokens: FORCED_MAX_TOKENS,
    tools: [PHASE1_TOOL as any],
    tool_choice: { type: "tool", name: PHASE1_TOOL.name } as any,
    system: system + repair,
    messages: [{ role: "user", content: userText }],
  });

  const input = extractToolInput(response, PHASE1_TOOL.name);
  if (!input || typeof input.composioActionName !== "string") {
    throw new Error("phase1: no usable tool_use input");
  }
  return {
    composioActionName: input.composioActionName,
    arguments:
      input.arguments && typeof input.arguments === "object"
        ? (input.arguments as Record<string, unknown>)
        : {},
    usage: {
      promptTokens: response.usage.input_tokens,
      completionTokens: response.usage.output_tokens,
    },
  };
}

export async function defaultPhase2(args: {
  tool: string;
  contract: MetricReadContract;
  composioActionName: string;
  redactedData: unknown;
  workspaceId?: string;
}): Promise<PointerReport & { usage?: ResolverUsage }> {
  const { client: anthropic, modelId } = await getModelClient("engine", { workspaceId: args.workspaceId });
  const system =
    "You locate the single scalar number in a tool's response that measures a requested metric. " +
    "Return the PATH to that number — never the number itself. If nothing in the response measures the metric, set measuresMetric=false.";
  const userText = JSON.stringify({
    tool: args.tool,
    metric: args.contract,
    action: args.composioActionName,
    response: args.redactedData,
  });

  const response = await anthropic.messages.create({
    model: modelId,
    max_tokens: FORCED_MAX_TOKENS,
    tools: [PHASE2_TOOL as any],
    tool_choice: { type: "tool", name: PHASE2_TOOL.name } as any,
    system,
    messages: [{ role: "user", content: userText }],
  });

  const input = extractToolInput(response, PHASE2_TOOL.name);
  if (!input || typeof input.responsePath !== "string") {
    throw new Error("phase2: no usable tool_use input");
  }
  return {
    responsePath: input.responsePath,
    measuresMetric: input.measuresMetric === true,
    unit: typeof input.unit === "string" ? input.unit : undefined,
    aggregation: typeof input.aggregation === "string" ? input.aggregation : undefined,
    window: typeof input.window === "string" ? input.window : undefined,
    usage: {
      promptTokens: response.usage.input_tokens,
      completionTokens: response.usage.output_tokens,
    },
  };
}
