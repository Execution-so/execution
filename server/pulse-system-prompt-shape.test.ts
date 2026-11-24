import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * Iron-rule shape regression: the system prompt template must NOT contain
 * certain sections after Phase 4. Pinning the contract prevents accidental
 * re-introduction of high-fabrication-risk sections in future PRs.
 *
 * Source moved from `server/routes/pulse.ts` to
 * `server/lib/pace/system-prompt.ts` on 2026-05-17 when the template was
 * extracted so the SSE handler `pulse-chat-stream.ts` could render the same
 * fully-contextualized prompt. The regex contract is unchanged.
 */
describe("pulse.ts system prompt shape (post-Phase-4)", () => {
  const src = readFileSync(
    resolve(__dirname, "lib/pace/system-prompt.ts"),
    "utf-8",
  );

  it("does not include the KEY RESULTS DATA section header", () => {
    expect(src).not.toMatch(/KEY RESULTS DATA:/);
  });

  it("does not include the INITIATIVES detail-list interpolation", () => {
    expect(src).not.toMatch(/INITIATIVES:\\n\$\{context\.initiativesDetailList/);
  });

  it("does not include STRATEGY GRAPH activity/patterns section", () => {
    expect(src).not.toMatch(/STRATEGY GRAPH \(recent activity & patterns\)/);
  });

  it("does not include PREDICTIVE INTELLIGENCE section", () => {
    expect(src).not.toMatch(/PREDICTIVE INTELLIGENCE:/);
  });

  it("keeps WORKSPACE HEALTH counts", () => {
    expect(src).toMatch(/WORKSPACE HEALTH/);
  });

  it("keeps DOCUMENT INTELLIGENCE section", () => {
    expect(src).toMatch(/DOCUMENT INTELLIGENCE:/);
  });

  it("keeps ACTIVE PLANS summary", () => {
    expect(src).toMatch(/ACTIVE PLANS:/);
  });

  it("adds the 'CALL THE TOOL' CRITICAL RULE for read-tool guidance", () => {
    expect(src).toMatch(/CALL THE MATCHING get_.*OR search_.*TOOL/i);
  });

  it("INTERNAL KR ID MAP drops inline current/baseline/target", () => {
    expect(src).not.toMatch(/Current: \$\{kr\.currentValue\}/);
  });

  it("includes the GitHub CRITICAL RULE pointing at the 4 GitHub read tools (W22)", () => {
    // §17.11: the rule lives in the shared assembler (system-prompt.ts), not pulse.ts.
    expect(src).toMatch(/CALL THE GITHUB TOOL/);
    expect(src).toMatch(/search_github_prs/);
    expect(src).toMatch(/get_initiative_github_activity/);
  });

  it("includes the INTERNAL PLAN ID MAP block (plan name → status → uuid)", () => {
    // 2026-05-23 fix: ACTIVE PLANS had names but no UUIDs, so Pace failed
    // get_plan_details name-lookups and fell back to the workspace summary.
    // Mirror the KR ID MAP: a separate internal block carrying the plan UUID.
    expect(src).toMatch(/INTERNAL PLAN ID MAP/);
    expect(src).toMatch(/\[PLAN_ID:/);
  });
});

describe("Bucket 2 — WORKFLOW PLANNING block", () => {
  const src = readFileSync(
    resolve(__dirname, "lib/pace/system-prompt.ts"),
    "utf-8",
  );

  it("contains the FIRST call rule for plan_workflow", () => {
    // Source is read as raw text; the outer template literal in pulse.ts uses
    // backticks, so inline `plan_workflow` is escaped as \`plan_workflow\`.
    // The regex tolerates either form.
    expect(src).toMatch(/call \\?`plan_workflow\\?` FIRST/);
  });

  it("mentions update_step with all four statuses", () => {
    expect(src).toContain("update_step");
    expect(src).toMatch(/in_progress[\s\S]*completed[\s\S]*failed[\s\S]*skipped/);
  });

  it("AVAILABLE TOOLS section includes plan_workflow and update_step entries", () => {
    expect(src).toMatch(/plan_workflow:.*declare a multi-step plan/i);
    expect(src).toMatch(/update_step:.*mark a step/i);
  });

  it("Phase 4 CRITICAL RULE block still intact (regression guard)", () => {
    expect(src).toMatch(/CALL THE MATCHING get_.*OR search_.*TOOL/);
    expect(src).toMatch(/get_current_focus FIRST/);
  });

  it("codex C1: contains the update_step rejection-handling rule", () => {
    expect(src).toContain("acknowledged:false, do not retry");
  });

  it("eng A4 + codex X19: contains the second-call prohibition", () => {
    expect(src).toContain("Call plan_workflow at most ONCE per turn");
  });
});

describe("Bug F (2026-05-18) — markdown-only output", () => {
  const src = readFileSync(
    resolve(__dirname, "lib/pace/system-prompt.ts"),
    "utf-8",
  );

  it("contains the explicit no-HTML constraint", () => {
    expect(src).toMatch(/markdown only.*never (use )?HTML/i);
  });

  it("names the offending tags so the rule is unambiguous", () => {
    // The model produced <table>/<tr>/<td>/<br> in a Bucket 2 v1 canary.
    expect(src).toMatch(/<table>/);
    expect(src).toMatch(/<td>/);
  });
});
