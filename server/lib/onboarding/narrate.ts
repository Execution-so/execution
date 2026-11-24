/**
 * server/lib/onboarding/narrate.ts
 *
 * Placeholder-substitution narration layer — the structural honesty guarantee.
 *
 * The model writes prose with TYPED SLOTS only (e.g. {{count}}). The server
 * substitutes locked detector facts and REJECTS any number the model typed
 * directly. Fabricated numbers are structurally impossible.
 *
 * Key design invariant: validate the TEMPLATE before substitution (strip slot
 * placeholders first, then scan the remainder for any digit / number-word /
 * $ / %). This closes the hole where a model could type the same digit as a
 * fact value and survive a post-substitution scan.
 */

import type Anthropic from "@anthropic-ai/sdk";
import { AI_MODELS } from "../ai-models";
import { getModelClient, type ModelClient } from "../ai/provider";
import { stripFence } from "../ai/strip-fence";
import type { CandidateSignal, SignalFact, SignalType } from "./detectors/types";

// ─── fabrication guard patterns ──────────────────────────────────────────────

/**
 * Matches number-words the model might use instead of digits.
 * Conservative: only common English numeric words.
 */
const NUMBER_WORDS =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen)\b/i;

// ─── fact formatting ─────────────────────────────────────────────────────────

/**
 * VALUE-ONLY render of a locked fact for slot substitution.
 * Applies currency ($) or percent (%) prefixes/suffixes, but does NOT append
 * the unit noun — the model's prose template supplies the noun.
 *
 * e.g. { value: 23, unit: "issues" } → "23"   (not "23 issues")
 *      { value: 42000, unit: "usd" }  → "$42,000"
 *      { value: 4, unit: "percent" }  → "4%"
 */
function formatFactValue(f: SignalFact): string {
  if (f.unit === "usd") return `$${f.value.toLocaleString("en-US")}`;
  if (f.unit === "percent") return `${f.value}%`;
  return f.value.toLocaleString("en-US");
}

// ─── core substitution + validation ─────────────────────────────────────────

/**
 * Substitute locked facts into {{slots}} with fabrication detection.
 *
 * Algorithm:
 *   1. Strip the known {{label}} slots from a COPY of the template.
 *   2. Any remaining {{...}} = unfilled slot → reject (return fallback).
 *   3. Any digit / number-word / $ / % in the stripped template (i.e. typed
 *      by the model) → reject (return fallback).
 *   4. Template is clean → substitute locked values into the ORIGINAL template.
 *
 * This validates the template BEFORE substitution, so a model that types the
 * same digit as a fact value is caught (the digit appears in the stripped
 * template where the slot used to be — but the slot itself was removed, so
 * any residual number is unambiguously model-authored).
 */
export function substituteAndValidate(
  slotProse: string,
  facts: SignalFact[],
  fallback: string,
): string {
  // 1. Remove the known slot placeholders from a working copy.
  let stripped = slotProse;
  for (const f of facts) {
    stripped = stripped.replaceAll(`{{${f.label}}}`, "");
  }

  // 2. Reject any unfilled slots ({{...}} patterns left behind).
  if (/\{\{.*?\}\}/.test(stripped)) return fallback;

  // 3. Reject model-typed numbers or currency/percent symbols in the remainder.
  if (/\d/.test(stripped) || NUMBER_WORDS.test(stripped) || /[$%]/.test(stripped)) {
    return fallback;
  }

  // 4. Template is clean — substitute the locked fact values into the original.
  let out = slotProse;
  for (const f of facts) {
    out = out.replaceAll(`{{${f.label}}}`, formatFactValue(f));
  }
  return out;
}

// ─── Anthropic tool definition ───────────────────────────────────────────────

const NARRATE_TOOL_NAME = "narrate_cards";

const NARRATE_TOOL: Anthropic.Tool = {
  name: NARRATE_TOOL_NAME,
  description:
    "Write one short Pace-voice sentence per signal card. Every number MUST use the provided {{slot}} placeholder — never type a digit, number-word, $, or % directly.",
  input_schema: {
    type: "object",
    properties: {
      cards: {
        type: "array",
        items: {
          type: "object",
          properties: {
            index: {
              type: "number",
              description:
                "The 0-based index of the candidate this card narrates — copy it from the candidate list exactly (candidate [0] → index: 0, candidate [1] → index: 1, etc.). Do not reorder.",
            },
            detector: {
              type: "string",
              description: "Detector name — must match the provided candidate exactly.",
            },
            type: {
              type: "string",
              enum: ["drift", "signal", "head_start"],
              description:
                "Signal type — match what was provided (this field is ignored; the server uses the locked candidate type).",
            },
            sourceLabel: {
              type: "string",
              description: "Human-readable source label, e.g. 'Linear', 'Stripe'.",
            },
            slotProse: {
              type: "string",
              description:
                "One short sentence with {{slot}} placeholders for every number. No digits, number-words, $, or % allowed outside slots.",
            },
          },
          required: ["index", "detector", "type", "slotProse"],
        },
      },
    },
    required: ["cards"],
  },
};

// ─── public types ────────────────────────────────────────────────────────────

export interface NarratedCard {
  detector: string;
  type: SignalType;
  sourceLabel: string;
  prose: string;
}

export interface NarrateUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface NarrateDeps {
  anthropic: Pick<Anthropic, "messages">;
}

export interface NarrateOpts {
  profile?: unknown;
  readSummary?: { dataPoints: number; toolCount: number };
  deps?: NarrateDeps;
  // Optional (eng-review 7A): threaded to getModelClient so a workspace-scoped
  // BYOK/sovereign key resolves instead of pinning to the platform key.
  // Wired from signal-engine.ts.
  workspaceId?: string;
}

export interface NarrateResult {
  cards: NarratedCard[];
  usage: NarrateUsage;
}

// ─── honest-floor card ───────────────────────────────────────────────────────

/**
 * Build the single deterministic card used when no candidates are available.
 * Never invents drift — always truthful about what Pace read (or didn't).
 */
function buildHonestFloorCard(readSummary?: { dataPoints: number; toolCount: number }): NarratedCard {
  let prose: string;
  if (readSummary) {
    // Use substituteAndValidate to apply the same honesty contract to the floor card.
    const dataPointsFact: SignalFact = { label: "dataPoints", value: readSummary.dataPoints, unit: "items" };
    const toolCountFact: SignalFact = { label: "toolCount", value: readSummary.toolCount, unit: "tools" };
    prose = substituteAndValidate(
      "Pace read {{dataPoints}} data points across {{toolCount}} connected tools — nothing alarming yet.",
      [dataPointsFact, toolCountFact],
      `Pace scanned your connected tools — everything looks healthy.`,
    );
  } else {
    prose = "Pace scanned your workspace — no signals detected yet.";
  }

  return {
    detector: "honest-floor",
    type: "signal",
    sourceLabel: "Pace",
    prose,
  };
}

// ─── narrateCards ────────────────────────────────────────────────────────────

/**
 * Narrate a ranked list of CandidateSignals into display-ready NarratedCards.
 *
 * Honest floor (no model call): if candidates.length === 0, returns ONE
 * deterministic card and usage { promptTokens: 0, completionTokens: 0 }.
 * Never invents drift.
 *
 * Otherwise: ONE forced-tool Sonnet call. For each returned card:
 *   - substituteAndValidate(slotProse, candidate.facts, candidate.computedClaim)
 *   - type / sources taken from the CANDIDATE (locked), not the model's output.
 *   - Cards with no matching candidate are dropped.
 *
 * Token budget NOT managed here — caller (B3) gates before and consumes after
 * using the returned usage object.
 */
export async function narrateCards(
  candidates: CandidateSignal[],
  opts: NarrateOpts = {},
): Promise<NarrateResult> {
  // ── Honest floor ──────────────────────────────────────────────────────────
  if (candidates.length === 0) {
    return {
      cards: [buildHonestFloorCard(opts.readSummary)],
      usage: { promptTokens: 0, completionTokens: 0 },
    };
  }

  // ── Build the model prompt ────────────────────────────────────────────────
  const candidateSummary = candidates
    .map((c, i) => {
      const factsStr = c.facts
        .map((f) => `  - {{${f.label}}} = ${f.value} ${f.unit}`)
        .join("\n");
      return [
        `[${i}] detector="${c.detector}" type="${c.type}" sources=[${c.sources.join(", ")}]`,
        `    computedClaim: "${c.computedClaim}"`,
        `    facts (use ONLY these slots):`,
        factsStr,
      ].join("\n");
    })
    .join("\n\n");

  const systemPrompt = `You are Pace — an elite strategic co-pilot at a SaaS company. Your tone is professional, insightful, and concise.

You will receive a list of ranked signal candidates. For each one, write exactly ONE short sentence in Pace's voice that surfaces the insight to a strategic leader.

CRITICAL HONESTY RULE: For every number in your sentence, you MUST use ONLY the provided {{slot}} placeholders whose names match the fact labels. NEVER type a digit, number-word ($, %), or percentage directly outside a placeholder. The server will REJECT any sentence that contains a number outside a slot and fall back to a raw claim.

Example:
  facts: {{count}} = 12, unit = "issues"
  GOOD: "{{count}} in-flight issues have no owner — this is slowing your team down."
  BAD:  "12 in-flight issues have no owner." ← REJECTED (typed "12" directly)
  BAD:  "{{count}} issues across 5 teams"    ← REJECTED (typed "5" directly)`;

  const userMessage = `Write one Pace-voice sentence per signal card below. Use ONLY {{slot}} placeholders for numbers — no digits, number-words, $, or % outside slots.

For each card, set the "index" field to the 0-based candidate index shown in brackets (e.g. [0] → index: 0, [1] → index: 1). Do not change the order or skip indices.

Candidates:
${candidateSummary}`;

  // ── Call the model (forced tool use) ─────────────────────────────────────
  let anthropic: Pick<Anthropic, "messages"> | ModelClient;
  let modelIdForCall: string = AI_MODELS.sonnet; // deps-injected tests keep today's id
  if (opts.deps?.anthropic) {
    anthropic = opts.deps.anthropic;
  } else {
    const resolved = await getModelClient("engine", { workspaceId: opts.workspaceId });
    anthropic = resolved.client;
    modelIdForCall = resolved.modelId;
  }

  const response = await anthropic.messages.create({
    model: modelIdForCall,
    max_tokens: 4096,
    tools: [NARRATE_TOOL],
    tool_choice: { type: "tool", name: NARRATE_TOOL_NAME },
    system: systemPrompt,
    messages: [{ role: "user", content: userMessage }],
  });

  const usage: NarrateUsage = {
    promptTokens: response.usage.input_tokens,
    completionTokens: response.usage.output_tokens,
  };

  // ── Handle max_tokens truncation (truncation lesson from MEMORY.md) ───────
  if (response.stop_reason === "max_tokens") {
    // Truncated — fall back to computedClaim for all candidates.
    const cards: NarratedCard[] = candidates.map((c) => ({
      detector: c.detector,
      type: c.type,
      sourceLabel: c.sources[0] ?? "Pace",
      prose: c.computedClaim,
    }));
    return { cards, usage };
  }

  // ── Extract the tool_use block ────────────────────────────────────────────
  const toolUseBlock = response.content.find(
    (c): c is Anthropic.ToolUseBlock =>
      c.type === "tool_use" && c.name === NARRATE_TOOL_NAME,
  );

  if (!toolUseBlock) {
    // No tool block — fall back to computedClaims.
    const cards: NarratedCard[] = candidates.map((c) => ({
      detector: c.detector,
      type: c.type,
      sourceLabel: c.sources[0] ?? "Pace",
      prose: c.computedClaim,
    }));
    return { cards, usage };
  }

  // tool_use input is already parsed (no JSON.parse needed); guard anyway for
  // any edge cases where the SDK might return a string (code-fence lesson).
  let rawInput = toolUseBlock.input as { cards: Array<{ index?: number; detector: string; type: string; sourceLabel: string; slotProse: string }> };
  if (typeof rawInput === "string") {
    try {
      // Strip code fences if present (Haiku/Sonnet fence lesson from MEMORY.md)
      const stripped = stripFence(rawInput as string);
      rawInput = JSON.parse(stripped);
    } catch {
      // Parse failed — fall back
      const cards: NarratedCard[] = candidates.map((c) => ({
        detector: c.detector,
        type: c.type,
        sourceLabel: c.sources[0] ?? "Pace",
        prose: c.computedClaim,
      }));
      return { cards, usage };
    }
  }

  const modelCards = rawInput.cards ?? [];

  // ── Substitute + validate each returned card ──────────────────────────────
  const cards: NarratedCard[] = [];
  for (let i = 0; i < modelCards.length; i++) {
    const modelCard = modelCards[i];
    // Resolve candidate by index (collision-free) — model supplies the 0-based
    // index it read from the prompt; fall back to position in the returned array.
    // DO NOT match by detector name: the same detector can emit multiple
    // candidates (e.g. staleHighActivity per project group), so name-matching
    // would map all cards for that detector to the FIRST candidate.
    const candidate =
      (typeof modelCard.index === "number" && candidates[modelCard.index] !== undefined)
        ? candidates[modelCard.index]
        : candidates[i];

    if (!candidate) continue; // no matching candidate — drop the card

    const prose = substituteAndValidate(
      modelCard.slotProse,
      candidate.facts,
      candidate.computedClaim, // deterministic fallback on fabrication
    );

    cards.push({
      detector: candidate.detector, // locked from candidate
      type: candidate.type,         // locked from candidate — model cannot change this
      sourceLabel: candidate.sources[0] ?? "Pace", // locked from candidate — model's sourceLabel is IGNORED
      prose,
    });
  }

  return { cards, usage };
}
