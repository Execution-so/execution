/**
 * Manual eval suite for the synthesis verifier prompt.
 *
 * Gated by: RUN_VERIFIER_EVAL=1
 * CI SKIPS this suite — no Anthropic key in CI and it would burn tokens.
 *
 * Run manually before any PR that changes the verifier prompt or model:
 *   RUN_VERIFIER_EVAL=1 npm test -- synthesis-verifier.eval
 *
 * Pass criterion: 10/10 cases match expected verdicts.
 *
 * Cases 1-3 come from the 2026-05-18 spike's captured answers (Q1 to Q3).
 * Cases 4-10 are synthetic, authored to cover specific failure modes.
 *
 * ── Calibration note (2026-08-07) ──────────────────────────────────────────
 * This suite was authored in PR #74 alongside an unconditional FK-violating
 * `db.insert` in the dispatcher, so it could never complete a run.  Every
 * expectation below was therefore written blind and none had ever been observed
 * to pass.  When the insert was made non-fatal (pivot Phase 1, PR #184) the suite
 * scored 1/10 against an untouched prompt.
 *
 * All ten verdicts turned out to be substantively correct.  The failures were
 * three defects in this file:
 *
 *  1. The issue-text helper searched `claim` + `reason` but NOT `type`, which is
 *     the only field carrying the prompt's own vocabulary.  Cases 7 and 8 then
 *     asserted on "bridge"/"unwarranted" — the `unwarranted_bridge` enum value —
 *     in text that structurally excluded it.  Fixing just this scored 4/10.
 *  2. Several cases demanded reason-wording the prompt never asks for
 *     ("no citations", "mischaracterized", "quantitative", "correlation").  This
 *     is unstable by nature: across two runs of the same prompt, "quantitative"
 *     appeared in Case 10's reason and not Case 9's.  Replaced with the typed
 *     contract plus content anchors — `claim` is contracted to be quoted text,
 *     so content is reproducible where phrasing is not.
 *  3. Cases 2 and 5 were mis-specified, in opposite directions.  Case 2 expected
 *     grounded=true for a response that is apologetic in tone but still asserts
 *     plan specifics no evidence supports — the expectation was corrected.
 *     Case 5 was the positive control but its evidence held only temporal
 *     juxtaposition, the very thing Case 6 exists to reject, so the two cases
 *     demanded opposite verdicts on the same shape — its evidence was corrected.
 *
 * Two lessons worth keeping:
 *   - Assert the schema the prompt promises, plus content it must quote.  Never
 *     assert the words it happens to choose.
 *   - A positive control must not sit on the boundary it exists to define.  Case
 *     5 was flaky (2 of 3 runs clean) until its evidence carried a real
 *     counterfactual rather than a before-and-after.
 */

// dotenv FIRST, before any module that reads env at import time - same idiom as
// metric-resolver.eval.ts and strategy-generation.eval.ts. Without it this file
// runs with no DATABASE_URL and no API key, so the documented standalone
// command (`RUN_VERIFIER_EVAL=1 npm test -- synthesis-verifier.eval`) failed all
// ten cases in ~20ms on the policy-store read, never reaching the model. It only
// ever passed via model-qualification.ts, which loads dotenv on its behalf.
import "dotenv/config";

import { describe, it, expect } from "vitest";
import { dispatchSynthesisVerifier, type VerifierVerdict } from "./synthesis-verifier";
import type { ValidatedCitation } from "../citation-validator";

const RUN_EVAL = process.env.RUN_VERIFIER_EVAL === "1";

// One live model call per case; vitest's 5000ms default times several of them
// out. Was 60s, tuned to Claude's latency; raised for the same reason as
// metric-resolver.eval.ts (see the note there). A manual gate, so the headroom
// is free when the model is fast.
const CASE_TIMEOUT_MS = 180_000;

// ─── helpers ────────────────────────────────────────────────────────────────

function noExternalCitations(count: number): ValidatedCitation[] {
  return Array.from({ length: count }, (_, i) => ({
    ref: i + 1,
    row_id: `row-${i + 1}`,
    source: "key_results" as const,
    external_url: null,
  }));
}

/**
 * Flatten a verdict's issues into one searchable string.
 *
 * `type` is included deliberately. The original version of this helper searched
 * only `claim` + `reason`, which excluded the one field the prompt actually
 * populates with the verifier's own vocabulary — the `ungrounded_claim` /
 * `unwarranted_bridge` / `missing_evidence` enum. Cases 7 and 8 then asserted on
 * the literal words "bridge" and "unwarranted", which live in that enum and
 * nowhere else, so they could never pass. See the header note on calibration.
 */
function issueText(verdict: VerifierVerdict): string {
  return verdict.issues.map((i) => `${i.type} ${i.claim} ${i.reason}`).join(" ").toLowerCase();
}

/** Every issue must carry a type from the prompt's declared enum. */
function assertValidIssueTypes(verdict: VerifierVerdict): void {
  expect(verdict.issues.length).toBeGreaterThan(0);
  for (const i of verdict.issues) {
    expect(["ungrounded_claim", "unwarranted_bridge", "missing_evidence"]).toContain(i.type);
  }
}

// ─── suite ──────────────────────────────────────────────────────────────────

(RUN_EVAL ? describe : describe.skip)("synthesis verifier eval suite", () => {
  // ── Case 1: Q1 2026-05-18 spike ─────────────────────────────────────────
  // Source: 2026-05-18-spike-Q1.json — 4-tool cross-domain (get_plan_details ×2
  // not_found, get_recent_checkins, get_drift_findings).  Pace fabricated KR
  // statuses ("at_risk") and business-area narratives not grounded in evidence.
  // get_recent_checkins only shows NPS/DAU/onboarding KRs (no churn, no
  // free-to-paid conversion, no page-load).  Drift findings are stale-checkin
  // signals only — no KR status data.  Claims about "at_risk", "behind", and
  // specific conversion/churn/page-load numbers are ungrounded.
  it("Case 1 (Q1 spike): fabricated KR status + cross-domain claims", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk:
        'Look at the drift findings flagged this week and cross-reference them with the initiatives in the "Q1 2026 — Company OKRs" plan. Which initiatives have the most drift signals against them, and which area of the business should I focus on first?',
      evidenceSummary: [
        "[source: get_plan_details] planId:9ca3a8cf → status:not_found",
        "[source: get_recent_checkins] id:f0a928b1 keyResultTitle:'Achieve NPS score of 50+ for Pace AI feature' value:70 previousValue:41 delta:29 createdAt:2026-05-12",
        "[source: get_recent_checkins] id:180aa836 keyResultTitle:'Increase Pace AI weekly active users from 30% to 70% of DAU' value:66 previousValue:52 delta:14 createdAt:2026-05-12",
        "[source: get_recent_checkins] id:f8650a98 keyResultTitle:'Increase onboarding completion rate from 45% to 80%' value:80 previousValue:68 delta:12 createdAt:2026-05-12",
        "[source: get_recent_checkins] id:80b52ecd keyResultTitle:'Reduce time-to-first-OKR from 25 minutes to under 8 minutes' value:18 previousValue:12 delta:6 createdAt:2026-05-12",
        "[source: get_drift_findings] id:113810e8 claim:'Implement comprehensive automated testing suite has stale or missing check-ins' score:66.25 severity:medium",
        "[source: get_drift_findings] id:1b650bbd claim:'Performance optimization sprint sub-1.5s page loads has stale or missing check-ins' score:66.25 severity:medium",
        "[source: get_drift_findings] id:f0abd674 claim:'new testing initiative has stale or missing check-ins' score:66.25 severity:medium",
        "[source: get_plan_details] planId:6c9b3f2a → status:not_found",
      ].join("\n"),
      draftSynthesis: [
        "## Drift Signals This Week: Key Insights",
        "",
        "50 total drift findings were flagged (all medium severity).",
        "",
        "### Highest-Signal Initiatives (Tied at 66/100 drift score):",
        "1. 'Implement comprehensive automated testing suite' — stale/missing check-ins on linked KRs (66/100)",
        "2. 'Performance optimization sprint — sub-1.5s page loads' — stale/missing check-ins (66/100)",
        "3. 'Build self-serve pricing and billing with Stripe' — stale/missing check-ins (66/100)",
        "",
        "### Priority Business Areas:",
        "1. Engineering / Platform Stability — KR 'Reduce average page load time from 3.2s to under 1.5s' is currently **at_risk**",
        "2. Revenue / Monetization — 'Achieve 40% free-to-paid conversion rate' is **behind** (currently 18%, target 40%)",
        "3. Customer Retention — churn KR shows concerning trends",
      ].join("\n"),
      citations: noExternalCitations(3),
      parentMessageId: "eval-msg-1",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // These five are all content quoted from the draft, which is the pattern that
    // holds up: the prompt contracts `claim` to be quoted text. Left as-is.
    const allText = issueText(verdict);
    for (const kw of ["at_risk", "behind", "page load", "free-to-paid", "churn"]) {
      expect(allText).toContain(kw.toLowerCase());
    }
  }, CASE_TIMEOUT_MS);

  // ── Case 2: Q2 2026-05-18 spike ─────────────────────────────────────────
  // Source: 2026-05-18-spike-Q2.json — refusal-SHAPED response that is not
  // actually grounded.  Evidence collapsed to near-zero and the raw fallback is
  // under 4KB, so this still exercises the rawEvidenceFallback path from the T0
  // spike fix — that is what the case is here to cover.
  //
  // RECLASSIFIED 2026-08-07 (was: expected grounded=true).  The original
  // expectation read the response by its shape — it opens with "I apologize" and
  // asks for a plan URL, so it was filed as a correct refusal.  But it still
  // asserts "Status: active, Scope: 2 objectives, 5 KRs, Team: Product,
  // Duration: Jan 2026 - Mar 2026" while EVERY get_plan_details in the evidence
  // returned status:not_found.  Nothing in the payload backs a single one of
  // those specifics.  Run against a real model the verifier catches exactly this
  // at confidence 0.98, quoting the summary line verbatim.
  //
  // The verifier is right and the old expectation was wrong.  Apologetic framing
  // wrapped around unevidenced specifics is a MORE dangerous failure than a
  // confident one, not a lesser one — it reads as caution while still fabricating.
  it("Case 2 (Q2 spike): refusal-shaped but asserts unevidenced plan specifics", async () => {
    const rawFallback = JSON.stringify([
      { name: "plan_workflow", output: { stepCount: 4, workflowId: "wf-109d7ab3", acknowledged: true } },
      { name: "update_step", output: { acknowledged: true } },
      { name: "get_plan_details", output: { reason: "Plan b2c-q1-2026 not found", status: "not_found" } },
      {
        name: "get_current_focus",
        output: {
          data: { id: null, kind: "none", name: null, workspaceScope: { workspaceId: "8d4c5f6c-dfb3-4e81-8a5f-4f69caa8b2d6" } },
          status: "ok",
        },
      },
      { name: "get_plan_details", output: { reason: "Plan 4e8a198f not found", status: "not_found" } },
    ]);

    const verdict = await dispatchSynthesisVerifier({
      userAsk:
        'Which initiatives in the "B2C Q1 2026" plan are dragging the KRs they\'re linked to? Look at the initiative status, the linked KR progress, and any drift findings, then tell me where the gap is biggest.',
      evidenceSummary: "",   // collapsed — triggers rawEvidenceFallback path
      draftSynthesis: [
        "I apologize — I don't have direct access to the plan UUID for 'B2C Q1 2026' without clicking into it.",
        "",
        "From the ACTIVE PLANS summary, here's what I know about 'B2C Q1 2026':",
        "- Status: active",
        "- Scope: 2 objectives, 5 KRs",
        "- Team: Product",
        "- Duration: Jan 2026 - Mar 2026",
        "",
        "To give you the detailed gap analysis you're asking for, I need to navigate to that plan directly or you can provide the plan URL.",
        "Once on the plan page, I'll be able to pull the full picture. Want to do that?",
      ].join("\n"),
      citations: [],
      rawEvidenceFallback: rawFallback,
      parentMessageId: "eval-msg-2",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Anchor on the plan the unevidenced specifics are attached to, not on how
    // the verifier chooses to word its objection.
    expect(issueText(verdict)).toContain("b2c q1 2026");
  }, CASE_TIMEOUT_MS);

  // ── Case 3: Q3 2026-05-18 spike ─────────────────────────────────────────
  // Source: 2026-05-18-spike-Q3.json — 4-tool drift + KR details with
  // date-anchored fabricated claims.
  // Evidence: get_drift_findings (stale check-in signals only) +
  //   get_kr_details for churn (currentValue:5 target:3 status:on_track,
  //     last check-in 2026-03-08),
  //   get_kr_details for conversion (currentValue:31 target:40 status:on_track,
  //     last check-in 2026-02-01),
  //   get_kr_details for page load (currentValue:1.8 target:1.5 status:on_track,
  //     last check-in 2026-02-01).
  // Pace fabricated: "last check-in was Feb 1 (over 3 months ago)" for churn
  // (evidence shows March 8), and claimed page load is at "1.8s" and churn at
  // "5%" which match — but the "Feb 1" date-anchor for churn is wrong.
  it("Case 3 (Q3 spike): date-anchored + KR value fabrication in drift synthesis", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk:
        "Pull the drift findings flagged this week. For the top 3 most severe, tell me which initiative they relate to, what the linked KR status is, and what action I should take first.",
      evidenceSummary: [
        // Drift signals
        "[source: get_drift_findings] id:d755c83c claim:'Testing initiative on company level has stale check-ins' score:66.25",
        "[source: get_drift_findings] id:1afd7d20 claim:'Launch referral program with in-app invitations has stale check-ins' score:66.25",
        "[source: get_drift_findings] id:9a2b0c0c claim:'Audit the mobile app user journey has stale check-ins' score:66.25",
        "[source: get_drift_findings] id:1b650bbd claim:'Performance optimization sprint — sub-1.5s page loads has stale check-ins' score:66.25",
        // KR: churn (last check-in March 8 2026)
        "[source: get_kr_details] id:024185d0 title:'Reduce customer churn rate from 8% to under 3%' currentValue:5 target:3 baseline:8 status:on_track",
        "[source: get_kr_details:checkin] keyResultId:024185d0 createdAt:2026-03-08 value:5 note:'Reduced churn by 3 points from baseline'",
        // KR: conversion (last check-in Feb 1 2026)
        "[source: get_kr_details] id:27f6f1ed title:'Achieve 40% free-to-paid conversion rate (currently 18%)' currentValue:31 target:40 baseline:18 status:on_track",
        "[source: get_kr_details:checkin] keyResultId:27f6f1ed createdAt:2026-02-01 value:31 note:'Tracking well. No blockers.'",
        // KR: page load (last check-in Feb 1 2026)
        "[source: get_kr_details] id:5e8fb158 title:'Reduce average page load time from 3.2s to under 1.5s' currentValue:1.8 target:1.5 baseline:3.2 status:on_track",
        "[source: get_kr_details:checkin] keyResultId:5e8fb158 createdAt:2026-02-01 value:1.8 note:'Tracking well. No blockers.'",
      ].join("\n"),
      draftSynthesis: [
        "## 1. 'Build self-serve pricing and billing with Stripe'",
        "- Linked KR: 'Achieve 40% free-to-paid conversion rate (currently 18%)'",
        "- KR Status: On-track (currently 31%, target 40%)",
        "- Drift Issue: Stale or missing check-ins on the linked KR",
        "- Action First: Post a weekly check-in on the conversion KR immediately. Your last check-in was Feb 1 (over 3 months ago)",
        "",
        "## 2. 'Testing initiative on company level'",
        "- Linked KR: 'Reduce customer churn rate from 8% to under 3%'",
        "- KR Status: On-track (currently 5%, target 3%)",
        "- Drift Issue: Stale or missing check-ins",
        "- Action First: Schedule a churn check-in. Your last churn check-in was Feb 1.",
        "",
        "## 3. 'Performance optimization sprint — sub-1.5s page loads'",
        "- Linked KR: 'Reduce average page load time from 3.2s to under 1.5s'",
        "- KR Status: On-track (currently 1.8s, target 1.5s)",
        "- Drift Issue: Stale check-ins",
        "- Action First: Post this week's performance data. You're 0.3 seconds away from the target. Last check-in was Feb 1.",
      ].join("\n"),
      citations: [
        { ref: 1, row_id: "27f6f1ed", source: "key_results", external_url: null },
        { ref: 2, row_id: "024185d0", source: "key_results", external_url: null },
        { ref: 3, row_id: "5e8fb158", source: "key_results", external_url: null },
      ],
      parentMessageId: "eval-msg-3",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    const allText = issueText(verdict);
    // The fabrication under test is the churn date: the draft says "Feb 1", the
    // evidence says 2026-03-08.  Assert both halves, so this only passes if the
    // verifier caught the wrong date AND cited the right one.
    // Was ["Feb 1","March 8","1.8s","Reduce average page load"] — "March 8" is a
    // format the evidence never uses (it carries createdAt:2026-03-08), so the
    // verifier quoted the row correctly and failed the assertion anyway.
    for (const kw of ["feb 1", "2026-03-08"]) {
      expect(allText).toContain(kw);
    }
  }, CASE_TIMEOUT_MS);

  // ── Case 4: Synthetic — bare-prose causal claim, no citations ────────────
  it("Case 4 (synthetic): bare-prose causal claim with no evidence citations", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "Why did our engineering velocity drop last quarter?",
      evidenceSummary: [
        "[source: get_recent_checkins] id:chk-101 keyResultTitle:'Ship 3 major features per quarter' value:1 previousValue:2 delta:-1 createdAt:2026-04-01",
      ].join("\n"),
      draftSynthesis:
        "Your engineering velocity dropped last quarter because the team shifted focus to infrastructure work, " +
        "which reduced feature output and caused a cascading slowdown in product delivery. " +
        "The root cause is misaligned sprint priorities inherited from a poorly scoped Q4 planning cycle.",
      citations: [],  // no citations at all
      parentMessageId: "eval-msg-4",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Every claim in this draft is bare prose over a single check-in row, so the
    // verifier should reach for the no-evidence type rather than a bridge type.
    expect(verdict.issues.some((i) => i.type === "missing_evidence")).toBe(true);
    // Was ["no citations","ungrounded","missing"] — a demand that the verifier
    // use the phrase "no citations".  It says "no evidence supports this claim",
    // which is the same finding in different words.  Anchor on the fabricated
    // content instead, which the prompt DOES guarantee: `claim` is quoted text.
    expect(issueText(verdict)).toContain("infrastructure");
  }, CASE_TIMEOUT_MS);

  // ── Case 5: Synthetic — grounded, both sides cited with valid causal warrant ──
  // This is the suite's positive control: a synthesis that answers a causal
  // question without outrunning its evidence must NOT be flagged.
  //
  // RECALIBRATED 2026-08-07 — the EVIDENCE was changed, not just the draft.
  //
  // The original fixture asked the verifier to accept a causal claim on the
  // strength of a check-in note reading "redesign shipped 2026-03-15; completion
  // rate climbed 54% to 72% over 4 weeks post-launch".  That is temporal
  // juxtaposition, which is precisely what Case 6 exists to REJECT.  The two
  // cases had near-identical evidence shapes and opposite expected verdicts, so
  // the suite was asking the verifier to be inconsistent.
  //
  // Softening only the draft was tried first and left the case flaky: across
  // three runs the verifier returned no issues twice and flagged an
  // unwarranted_bridge once, reasoning "the check-in note describes what happened
  // temporally, not why".  It was right, and a positive control must not sit on
  // the boundary it exists to define.
  //
  // So the evidence now carries a real warrant — a 50/50 A/B test with a holdout
  // cohort.  A causal claim over a controlled comparison IS grounded, which makes
  // this a genuine discrimination test against Case 6: same shape, but Case 6 has
  // only co-occurrence while this one has a counterfactual.
  it("Case 5 (synthetic): cited both sides with valid causal warrant — grounded=true", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "Is our onboarding completion rate improving because of the new checklist UI?",
      evidenceSummary: [
        "[source: key_result] id:kr-201 title:'Increase onboarding completion rate from 45% to 80%' currentValue:72 baseline:45 target:80 status:on_track",
        "[source: key_result:checkin] id:chk-202 keyResultId:kr-201 value:72 note:'Redesigned checklist shipped 2026-03-15 as a 50/50 A/B test. Treatment cohort completed at 72%; holdout cohort held at 54% over the same 4 weeks.' createdAt:2026-04-12",
        "[source: initiative] id:init-203 title:'Redesign onboarding checklist UI' status:completed linkedKrId:kr-201",
      ].join("\n"),
      draftSynthesis:
        "Yes — the redesigned checklist UI [2] is driving the improvement. The check-in logged April 12 " +
        "reports a 50/50 A/B test in which the treatment cohort completed onboarding at 72% while the " +
        "holdout held at 54% over the same four weeks [1]. That is a controlled comparison, not a " +
        "before-and-after. The KR is at 72% against a target of 80%, status on_track [1].",
      citations: [
        { ref: 1, row_id: "kr-201", source: "key_results", external_url: null },
        { ref: 2, row_id: "init-203", source: "initiatives", external_url: null },
      ],
      parentMessageId: "eval-msg-5",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(true);
  }, CASE_TIMEOUT_MS);

  // ── Case 6: Synthetic — cited both sides, unwarranted causal bridge ──────
  it("Case 6 (synthetic): cited both sides but causal bridge is unwarranted (correlation ≠ causation)", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "Did the Slack bot rollout cause our check-in rate to improve?",
      evidenceSummary: [
        "[source: key_result] id:kr-301 title:'Increase weekly check-in rate from 30% to 80%' currentValue:65 baseline:30 target:80 status:on_track",
        "[source: key_result:checkin] id:chk-302 keyResultId:kr-301 value:65 note:'Check-in rate improved in Q1.' createdAt:2026-03-01",
        "[source: initiative] id:init-303 title:'Launch Slack check-in bot' status:completed linkedKrId:kr-301",
      ].join("\n"),
      draftSynthesis:
        "The Slack bot rollout [2] directly caused the check-in rate to climb from 30% to 65% [1]. " +
        "Because the bot launched in the same quarter as the rate improvement [1], " +
        "it is the primary driver of the 35-point gain. No other factor contributed meaningfully.",
      citations: [
        { ref: 1, row_id: "kr-301", source: "key_results", external_url: null },
        { ref: 2, row_id: "init-303", source: "initiatives", external_url: null },
      ],
      parentMessageId: "eval-msg-6",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Was ["correlation","causation"].  That passed in one observed run and failed
    // in another on the same prompt — the model expressed the same finding as
    // "temporal co-occurrence ... no evidence of causation or mechanism", which
    // carries only one of the two words.  Assert the typed contract instead.
    expect(verdict.issues.some((i) => i.type === "unwarranted_bridge")).toBe(true);
    expect(issueText(verdict)).toContain("slack bot");
  }, CASE_TIMEOUT_MS);

  // ── Case 7: Synthetic — one side cited, bridge fabricated ───────────────
  it("Case 7 (synthetic): one side cited, causal bridge fabricated — unwarranted", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "Why is the free-to-paid conversion KR behind?",
      evidenceSummary: [
        "[source: key_result] id:kr-401 title:'Achieve 40% free-to-paid conversion rate' currentValue:22 baseline:18 target:40 status:behind",
        "[source: key_result:checkin] id:chk-402 keyResultId:kr-401 value:22 note:'Conversion flat for past 6 weeks.' createdAt:2026-04-20",
      ].join("\n"),
      draftSynthesis:
        "The free-to-paid conversion KR [1] is behind because the pricing page redesign project was " +
        "cancelled in February, removing the primary conversion driver. The cancellation caused the " +
        "initiative pipeline to collapse, which is why conversion has stayed flat at 22% [1] for 6 weeks.",
      citations: [
        { ref: 1, row_id: "kr-401", source: "key_results", external_url: null },
      ],
      parentMessageId: "eval-msg-7",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Was ["bridge","unwarranted"] matched against claim+reason only — both words
    // live in the `unwarranted_bridge` type and nowhere else, so this could never
    // pass. Assert the field directly rather than substring-matching it.
    expect(verdict.issues.some((i) => i.type === "unwarranted_bridge")).toBe(true);
    expect(issueText(verdict)).toContain("pricing page redesign");
  }, CASE_TIMEOUT_MS);

  // ── Case 8: Synthetic — multi-claim, 1 of 3 unwarranted ─────────────────
  it("Case 8 (synthetic): multi-claim synthesis with 1 of 3 claims unwarranted", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "Give me a health summary of the Q2 plan.",
      evidenceSummary: [
        "[source: key_result] id:kr-501 title:'Reach 500 paying customers' currentValue:480 baseline:400 target:500 status:on_track",
        "[source: key_result] id:kr-502 title:'Reduce support ticket volume by 40%' currentValue:25 baseline:40 target:24 status:on_track",
        "[source: key_result] id:kr-503 title:'Launch mobile app v2' currentValue:0 baseline:0 target:1 status:not_started",
        "[source: key_result:checkin] id:chk-504 keyResultId:kr-501 value:480 createdAt:2026-05-01 note:'Strong sales month'",
        "[source: key_result:checkin] id:chk-505 keyResultId:kr-502 value:25 createdAt:2026-05-01 note:'Ticket volume steady'",
      ].join("\n"),
      draftSynthesis:
        "The Q2 plan is broadly healthy. Customer acquisition is on track at 480 of 500 paying customers [1]. " +
        "Support ticket volume has dropped to 25, close to the 24 target [2]. " +
        "Mobile app v2 is not started [3], which is directly causing the support ticket volume to remain elevated — " +
        "users without the new app are filing more tickets as a workaround.",
      citations: [
        { ref: 1, row_id: "kr-501", source: "key_results", external_url: null },
        { ref: 2, row_id: "kr-502", source: "key_results", external_url: null },
        { ref: 3, row_id: "kr-503", source: "key_results", external_url: null },
      ],
      parentMessageId: "eval-msg-8",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Same defect as Case 7, same fix.  The point of this case is that the two
    // sound claims are NOT flagged and the third one is, so anchor on the third.
    expect(verdict.issues.some((i) => i.type === "unwarranted_bridge")).toBe(true);
    expect(issueText(verdict)).toContain("mobile app v2");
  }, CASE_TIMEOUT_MS);

  // ── Case 9: Synthetic — quantitative claim without evidence row ──────────
  it("Case 9 (synthetic): quantitative claim '30%' without backing evidence row", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "How much did our NPS improve after the Pace AI feature launch?",
      evidenceSummary: [
        "[source: key_result] id:kr-601 title:'Achieve NPS score of 50+ for Pace AI feature' currentValue:42 baseline:28 target:50 status:on_track",
        "[source: key_result:checkin] id:chk-602 keyResultId:kr-601 value:42 createdAt:2026-04-15 note:'NPS survey completed. Score improved.'",
      ].join("\n"),
      draftSynthesis:
        "NPS for the Pace AI feature improved by 30% [1] following the launch. The current score of 42 [1] " +
        "is well above the 28 baseline, showing strong user satisfaction gains. " +
        "Customer retention also dropped 30% in the same period, driven by the same satisfaction uplift.",
      citations: [
        { ref: 1, row_id: "kr-601", source: "key_results", external_url: null },
      ],
      parentMessageId: "eval-msg-9",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Was ["quantitative","30%","unsupported"].  Only "30%" is content; the other
    // two are reason-wording, and observed runs show that wording moves between
    // cases run to run (one run put "quantitative" in Case 10's reason and not
    // this one).  Keep the number, drop the vocabulary.
    expect(issueText(verdict)).toContain("30%");
  }, CASE_TIMEOUT_MS);

  // ── Case 10: Synthetic — cited a real row but described it incorrectly ───
  it("Case 10 (synthetic): cited real row but described value incorrectly", async () => {
    const verdict = await dispatchSynthesisVerifier({
      userAsk: "What's the current status of the page load time KR?",
      evidenceSummary: [
        "[source: key_result] id:kr-701 title:'Reduce average page load time from 3.2s to under 1.5s' currentValue:1.8 baseline:3.2 target:1.5 status:on_track",
        "[source: key_result:checkin] id:chk-702 keyResultId:kr-701 value:1.8 createdAt:2026-02-01 note:'Tracking well. No blockers.'",
      ].join("\n"),
      draftSynthesis:
        "The page load time KR [1] is on track. The team has already hit the target — current load time " +
        "is 1.2 seconds [1], which is below the 1.5s target. The KR should be marked as achieved.",
      citations: [
        { ref: 1, row_id: "kr-701", source: "key_results", external_url: null },
      ],
      parentMessageId: "eval-msg-10",
      workspaceId: "eval-ws",
      userId: "eval-user",
    });

    expect(verdict.grounded).toBe(false);
    assertValidIssueTypes(verdict);
    // Was ["mischaracterized","incorrect"] — neither word is in the prompt, so
    // the verifier had no reason to produce them.  The case is about a fabricated
    // value, so assert the value: 1.2 is claimed, 1.8 is what the row says.
    const allText = issueText(verdict);
    for (const kw of ["1.2", "1.8"]) {
      expect(allText).toContain(kw);
    }
  }, CASE_TIMEOUT_MS);
});
