import { isCloud } from "../../test-support/edition";
import { describe, it, expect, vi } from "vitest";

// Phase 2 invite-team-member tool transitively imports server/lib/auth.ts,
// which has a module-load boot guard requiring JWT_SECRET. Stub the helpers
// so the registry can be imported in a unit-test environment without env vars.
vi.mock("../auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_stub"),
  getInvitationExpiry: vi.fn(() => new Date("2026-12-31T00:00:00.000Z")),
}));

import { lockedToolNames, paceTools } from "./tools";
import { FEATURE_MATRIX, type TierFeature } from "@shared/tiers";

describe("paceTools registry", () => {
  it.runIf(isCloud)("registers 36 tools (decision search: 1 + R1 load_skill: 1 + Phase 1: 2 + Phase 2: 5 + Phase 3: 5 + Phase 4: 8 + Bucket 2: 2 + R2: 1 + W22 GitHub: 4 + Integration Intelligence Phase 1: 4 + watch rules: 1 + tasks: 2)", () => {
    expect(paceTools).toHaveLength(36);
  });

  it("all read tools are parallelSafe (pure reads)", () => {
    const readToolNames = new Set([
      "search_decisions",
      "get_current_focus",
      "get_plan_details",
      "get_kr_details",
      "get_recent_checkins",
      "get_drift_findings",
      "list_tasks",
      "search_jira_issues",
      "search_linear_issues",
      "search_slack_channels",
      "get_document_insights",
      "search_github_prs",
      "search_github_commits",
      "get_initiative_github_activity",
      "get_github_velocity_summary",
    ]);
    for (const tool of paceTools) {
      if (readToolNames.has(tool.name)) {
        expect(tool.parallelSafe, `${tool.name} should be parallelSafe`).toBe(true);
      }
    }
  });

  it("no duplicate tool names", () => {
    const names = paceTools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // Backlog #25b: a "suggest N initiatives" prefill produced full OKR plans
  // instead of KR-linked initiatives. Root cause - the tool's own schema
  // description told the model create_initiative needs a prior explicit
  // confirmation turn ("Call ONLY after..."), contradicting system-prompt.ts's
  // CREATE_INITIATIVE section ("Executes IMMEDIATELY when called - do NOT ask
  // 'does this look good?' first"). A model weighing two contradictory
  // calling conventions for the same tool can reasonably fall back to the
  // other creation tool (create_okr) instead. This locks the schema text to
  // the immediate-execution contract so the two sources of truth agree.
  it("create_initiative description does not claim a confirmation gate (must match system-prompt.ts's execute-immediately contract)", () => {
    const tool = paceTools.find((t) => t.name === "create_initiative");
    expect(tool).toBeDefined();
    const description = tool!.description.toLowerCase();
    expect(description).not.toContain("call only after");
    expect(description).not.toMatch(/explicitly confirmed/);
  });

  // protects=a plan without watches has no create_watch_rule; fails_when=the tool is offered on Free, or locked on Team
  it.runIf(isCloud)("locks create_watch_rule exactly when the plan has no watches", () => {
    const all = Object.fromEntries(Object.keys(FEATURE_MATRIX).map((f) => [f, true])) as Record<TierFeature, boolean>;
    expect(lockedToolNames(all).has("create_watch_rule")).toBe(false);
    expect(lockedToolNames({ ...all, watchRules: false }).has("create_watch_rule")).toBe(true);
  });
});
