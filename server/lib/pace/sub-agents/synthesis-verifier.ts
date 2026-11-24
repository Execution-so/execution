import { db } from "../../../db";
import { pulseVerifierVerdicts } from "@shared/schema";
import { trackSubAgentUsage } from "../../billing/token-tracker";
import type { ValidatedCitation } from "../citation-validator";
import { getModelClient } from "../../ai/provider";
import { stripFence } from "../../ai/strip-fence";

export type VerifierIssue = {
  type: "ungrounded_claim" | "unwarranted_bridge" | "missing_evidence";
  claim: string; reason: string;
};
export type VerifierVerdict = {
  grounded: boolean; issues: VerifierIssue[]; confidence: number; latency_ms: number;
};

export type DispatchParams = {
  userAsk: string;
  evidenceSummary: string;
  draftSynthesis: string;
  citations: ValidatedCitation[];
  parentMessageId: string;
  workspaceId: string;
  userId: string;
  // T0 spike (2026-05-18): when summary collapses (all tools 404, no citations to extract),
  // pass the raw tool envelope as a fallback so the verifier has *something* to validate against.
  // Caller (pulse-chat-stream.ts) provides the JSON-stringified raw tool outputs; the dispatcher
  // decides whether to use it based on `evidenceSummary.length`.
  rawEvidenceFallback?: string;
};

// T0 spike threshold: if evidenceSummary is shorter than this, treat as "collapsed" and use rawEvidenceFallback.
// 100 chars is enough to fit a single `[source] id:{}` line — anything shorter means we extracted basically nothing.
const SUMMARY_COLLAPSE_THRESHOLD = 100;
// Hard ceiling on the raw fallback. Above this, prefer the (sparse) summary over a huge raw blob
// that blows the per-call cost model. v1 raw tool envelopes are typically 10-50KB; 4KB is the
// inflection point where the summary's compression case stops paying off.
const RAW_FALLBACK_MAX_CHARS = 4096;
// Output ceiling. Was 1024, which fit Haiku's terseness and nothing else: the
// 2026-08-07 candidate qualification lost 8 cases to responses cut mid-JSON,
// where the content was correct. max_tokens is a CAP, not a target, so a terse
// model still stops at ~250 tokens and pays nothing for the headroom. Matches
// metric-resolver's FORCED_MAX_TOKENS and memory
// anthropic-tool-use-max-tokens-truncation (">= 4096 for narrative outputs").
const VERIFIER_MAX_TOKENS = 4096;

const SYSTEM = `You audit a Pace synthesis response against the tool results that produced it.

Determine whether each substantive claim is grounded in the evidence.

GROUNDED when:
- The factual basis appears in the evidence (specific row_id, value, or relationship).
- Any cross-domain causal claim has supporting evidence on BOTH sides.

UNGROUNDED when:
- A relationship is asserted that the evidence does not support.
- A cited row does not appear in the evidence (fabricated reference).
- A quantitative claim has no evidence row backing it.

Return ONLY this JSON, no prose, no markdown fence:
{"grounded":boolean,"issues":[{"type":"ungrounded_claim"|"unwarranted_bridge"|"missing_evidence","claim":"quoted text","reason":"one sentence"}],"confidence":0.0-1.0}`;

export async function dispatchSynthesisVerifier(p: DispatchParams): Promise<VerifierVerdict> {
  const start = Date.now();

  // T0 spike defensive guard: if summarization extracted basically nothing AND the raw evidence
  // fits under the cost ceiling, fall back to raw. Handles cases like spike Q2 where every
  // tool call returned `status: "not_found"` — summary collapsed to 0 chars and the verifier
  // had nothing to chew on. Without this guard, the verifier would still fire but with no
  // evidence, producing low-confidence false positives.
  const useRawFallback =
    p.evidenceSummary.length < SUMMARY_COLLAPSE_THRESHOLD &&
    p.rawEvidenceFallback != null &&
    p.rawEvidenceFallback.length <= RAW_FALLBACK_MAX_CHARS;
  const evidencePayload = useRawFallback ? p.rawEvidenceFallback! : p.evidenceSummary;

  const userMessage = `USER ASKED: ${p.userAsk}

EVIDENCE:
${evidencePayload}

PACE'S DRAFT SYNTHESIS:
${p.draftSynthesis}

CITATIONS:
${JSON.stringify(p.citations.map((c) => ({ ref: c.ref, row_id: c.row_id, source: c.source })))}`;

  const { client: anthropic, modelId } = await getModelClient("interface", { workspaceId: p.workspaceId });

  let response;
  try {
    response = await anthropic.messages.create({
      model: modelId,
      max_tokens: VERIFIER_MAX_TOKENS,
      system: SYSTEM,
      messages: [{ role: "user", content: userMessage }],
    });
  } catch (err) {
    await trackSubAgentUsage({
      workspaceId: p.workspaceId, userId: p.userId,
      model: "interface", modelId, requestType: "verifier_fail",
      promptTokens: 0, completionTokens: 0,
      parentMessageId: p.parentMessageId,
    }).catch(() => {});
    throw err;
  }

  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock?.type === "text" ? textBlock.text : "";

  let parsed: VerifierVerdict;
  try {
    const obj = JSON.parse(stripFence(rawText));
    parsed = {
      grounded: Boolean(obj.grounded),
      issues: Array.isArray(obj.issues) ? obj.issues : [],
      confidence: typeof obj.confidence === "number" ? obj.confidence : 0,
      latency_ms: Date.now() - start,
    };
  } catch {
    await trackSubAgentUsage({
      workspaceId: p.workspaceId, userId: p.userId,
      model: "interface", modelId, requestType: "verifier_fail",
      promptTokens: response.usage.input_tokens, completionTokens: response.usage.output_tokens,
      parentMessageId: p.parentMessageId,
    }).catch(() => {});
    // Truncation is OUR ceiling cutting a correct answer short, not the model
    // producing bad output - and the two need different fixes, so they must not
    // share an error message. The 2026-08-07 qualification scored 8 truncated
    // candidate responses as "malformed JSON" and read as a model defect.
    // openai-compat maps finish_reason "length" onto this same value, so the
    // check is provider-neutral.
    if (response.stop_reason === "max_tokens") {
      throw new Error(
        `Verifier truncated at max_tokens=${VERIFIER_MAX_TOKENS} - raise the ceiling for this model: ${rawText.slice(0, 200)}`,
      );
    }
    throw new Error(`Verifier malformed JSON: ${rawText.slice(0, 200)}`);
  }

  // Swallow billing-write failures — verifier MUST NOT break the user stream
  // (CLAUDE.md rule). Matches the .catch() pattern in the two error branches
  // above. The verdict is still persisted below; usage tracking is best-effort.
  await trackSubAgentUsage({
    workspaceId: p.workspaceId, userId: p.userId,
    model: "interface", modelId, requestType: "verifier",
    promptTokens: response.usage.input_tokens, completionTokens: response.usage.output_tokens,
    parentMessageId: p.parentMessageId,
  }).catch(() => {});

  // Same swallow as the tracking calls above, and for the same reason: the
  // verdict row is observability, not the thing under test, so a write failure
  // must not take the verdict down with it. onConflictDoNothing covers the
  // duplicate-key case only - it does NOT cover the FK violation raised when
  // parentMessageId is not a real pulse_messages row, which is exactly what the
  // eval's synthetic ids produce (that FK error made the CLAUDE.md-mandated
  // 10/10 gate unrunnable against a real DB for its whole life).
  await db.insert(pulseVerifierVerdicts).values({
    messageId: p.parentMessageId,
    grounded: parsed.grounded,
    issues: parsed.issues,
    confidence: parsed.confidence.toFixed(2),
    latencyMs: parsed.latency_ms,
  }).onConflictDoNothing().catch(() => {});

  return parsed;
}
