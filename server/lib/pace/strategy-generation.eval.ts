// dotenv first so .env populates process.env with the REAL Anthropic key
// before the provider seam's getModelClient() reads it. Same idiom as
// metric-resolver.eval.ts - ESM runs imports top-to-bottom, so this
// side-effect import runs before any module reads the key.
import "dotenv/config";

/**
 * Manual eval suite for strategy generation validity (eng-review 13A) - the
 * ENGINE-role qualification gate. OKR generation is the #1 quality cliff
 * per PIVOT_ASSESSMENT, so a qualified engine model must produce VALID,
 * model-authored strategy (not the canned fallback) on most fixtures.
 *
 * Gated by: RUN_STRATEGY_EVAL=1
 * CI SKIPS this suite - no Anthropic key in CI and it would burn tokens.
 *
 * Run manually before any PR that changes the strategy-generation prompt,
 * validation, or model:
 *   RUN_STRATEGY_EVAL=1 npm test -- strategy-generation.eval
 *
 * Pass criterion: >= 4/5 fixtures produce a valid, non-fallback strategy
 * inside the shape the prompt states (at most 4 objectives, 2 to 4 key results
 * each), and >= 3/5 come back at the default of exactly 2 objectives. Every
 * fixture names two or three outcomes, so none of them calls for more.
 */

import { describe, it, expect } from "vitest";
import { getModelClient } from "../ai/provider";
import { runStrategyGenerationV2 } from "./strategy-generation-runner";

const RUN = process.env.RUN_STRATEGY_EVAL === "1";
const PASS_THRESHOLD = 4; // of 5 - a qualified engine produces VALID strategy without canned fallback
// of 5 - the default is advice to the model, so it is measured here. Not
// calibrated against a live run yet: one fixture of slack below the four that
// name exactly two outcomes.
const DEFAULT_SHAPE_THRESHOLD = 3;

// All five fixtures run sequentially inside ONE `it()`, so the timeout is a
// budget for the whole set, not for one call. It was a flat 300s = 60s/case,
// which is tight even for Claude once the runner retries, and the 2026-08-07
// candidate qualification lost the entire suite to it - scoring 0/1 without
// ever learning which fixtures the model could do. Expressed per case so the
// budget follows the fixture count instead of silently tightening when one is
// added. Manual gate (CI skips it), so a fast model pays nothing for the room.
const CASE_BUDGET_MS = 180_000;

// Five realistic onboarding endings (the V2 prompt carries the heavy lifting;
// these exercise breadth: B2B SaaS, marketplace, consumer, agency, hardware).
const CASES: Array<{ name: string; msgs: Array<{ role: "user" | "assistant"; content: string }> }> = [
  { name: "b2b-saas-churn", msgs: [{ role: "user", content: "We're a 30-person B2B SaaS for restaurant inventory. Biggest problem: 4% monthly churn and slow onboarding. This year we need churn under 2% and 200 new logos." }] },
  { name: "marketplace-liquidity", msgs: [{ role: "user", content: "Two-sided marketplace for freelance videographers. Supply is fine; demand-side repeat purchase is 12%. Goal: 30% repeat purchase and expand to 3 new cities." }] },
  { name: "consumer-retention", msgs: [{ role: "user", content: "Consumer habit-tracking app, 80k MAU, D30 retention 9%. We want D30 at 20% and to launch a paid tier at $5/mo reaching 3% conversion." }] },
  { name: "agency-productize", msgs: [{ role: "user", content: "12-person design agency moving to productized services. Today 90% revenue is bespoke. Target: 40% recurring revenue and 15 productized clients by year end." }] },
  { name: "hardware-preorders", msgs: [{ role: "user", content: "We make a smart garden sensor. 500 units sold, CAC too high at $80. Goals: CAC under $40, 5k preorders for v2, and a retail partnership." }] },
];

describe.skipIf(!RUN)("strategy-generation validity (engine-role qualification gate)", () => {
  it(`produces valid, non-fallback, in-shape strategy on >= ${PASS_THRESHOLD}/5 fixtures, >= ${DEFAULT_SHAPE_THRESHOLD}/5 at 2 objectives`, async () => {
    // Resolve BOTH the client and the modelId - and pass modelId through
    // explicitly below. runStrategyGenerationV2's modelId param defaults to
    // AI_MODELS.sonnet (T4), so letting it default here would silently test
    // Claude Sonnet no matter which candidate model this harness resolved to.
    const { client, modelId } = await getModelClient("engine");
    const start = new Date(); const end = new Date(start.getTime() + 90 * 86400_000);
    let passed = 0;
    let atDefault = 0;
    for (const c of CASES) {
      const result = await runStrategyGenerationV2(client, c.msgs, start, end, () => {}, "", modelId);
      const krCounts = result.data.objectives.map((o) => o.keyResults.length);
      console.log(`[strategy-eval] "${c.name}": ${krCounts.length} objectives, key results ${krCounts.join("/")}`);
      const inShape = krCounts.length <= 4 && krCounts.every((n) => n >= 2 && n <= 4);
      // isFallback=false means the model's output survived validateGeneratedStrategy
      // (the runner validates + retries internally) without the canned fallback.
      if (!result.isFallback && inShape) passed++;
      else console.warn(`[strategy-eval] ${result.isFallback ? "FELL BACK" : "OUT OF SHAPE"} on fixture "${c.name}"`);
      if (!result.isFallback && krCounts.length === 2) atDefault++;
    }
    console.log(`[strategy-eval] ${passed}/5 valid, model-authored and in shape; ${atDefault}/5 at the default of 2 objectives`);
    expect(passed).toBeGreaterThanOrEqual(PASS_THRESHOLD);
    expect(atDefault).toBeGreaterThanOrEqual(DEFAULT_SHAPE_THRESHOLD);
  }, CASE_BUDGET_MS * CASES.length);
});
