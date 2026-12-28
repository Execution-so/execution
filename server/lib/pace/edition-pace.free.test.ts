import { describe, it, expect, vi } from "vitest";

// The public copy ships edition-pace.public.ts as edition-pace.ts: no memory.
vi.mock("../../edition-pace", () => import("../../edition-pace.public"));

import { paceTools } from "./tools";
import { allSkillToolNames, coreToolNames, STATIC_SKILLS } from "./skills/registry";
import { assembleSystemPrompt, type WorkspaceContext } from "./system-prompt";

const workspaceContext = {
  workspace: { name: "Acme Corp" },
  userRole: "editor",
  okrSummary: "",
  workspaceTeams: [],
  userTeams: [],
  healthMetrics: { totalOKRs: 0, rottingOKRs: 0, atRiskKRs: 0, onTrackKRs: 0, totalInitiatives: 0, blockedInitiatives: 0, delayedInitiatives: 0, healthScore: 0 },
  krReferenceList: [],
  activePlansSummary: "",
  planReferenceList: [],
  documentContext: { companyInsights: "No company-level documents processed.", teamInsights: "No team-level documents processed.", recentUploads: "" },
  memoryContext: "- notion: Roadmap DB: the team's roadmap",
} as WorkspaceContext;

// fails_when=the free edition offers or names a memory tool it does not have
describe("Pace without memory (free edition)", () => {
  it("registers no memory tools and the skill registry still covers exactly the registered tools", () => {
    const names = paceTools.map((t) => t.name);
    expect(names).not.toContain("search_decisions");
    expect(names).not.toContain("note_memory");
    expect(names).not.toContain("recall_memory");
    expect(coreToolNames()).not.toContain("note_memory");
    const registered = new Set([...names, "load_skill"]);
    expect(new Set(allSkillToolNames())).toEqual(registered);
  });

  it("keeps integration knowledge in the prompt but never mentions the memory tools", () => {
    const out = assembleSystemPrompt({
      workspaceContext,
      integrations: [],
      budgetCheck: { used: 0, budget: 0, usagePercent: 0, tier: "free", isTrialing: false },
      user: { fullName: "Test User", jobTitle: "Engineer" },
      userRole: "editor",
      pageContext: null,
      roomContext: null,
    });
    expect(out).toContain("- notion: Roadmap DB: the team's roadmap");
    expect(out).not.toContain("search_decisions");
    expect(out).not.toContain("note_memory");
    expect(out).not.toContain("recall_memory");
  });
});

const AGENT_TOOLS = [
  "auto_checkin", "jira_create_issues", "linear_create_issues",
  "clickup_create_tasks", "slack_send_message", "slack_send_dm",
];

// fails_when=the free edition offers or names a proposal tool it does not have
describe("Pace without agent actions (free edition)", () => {
  it("registers no proposal tools and drops the ClickUp skill, which has nothing left", () => {
    const names = paceTools.map((t) => t.name);
    for (const t of AGENT_TOOLS) expect(names).not.toContain(t);
    for (const tool of paceTools) for (const t of AGENT_TOOLS) expect(tool.description).not.toContain(t);
    expect(STATIC_SKILLS.map((s) => s.name)).not.toContain("clickup");
    expect(STATIC_SKILLS.find((s) => s.name === "jira")?.toolNames).toEqual(["search_jira_issues"]);
  });

  it("never names a proposal tool, even with every integration connected", () => {
    const out = assembleSystemPrompt({
      workspaceContext,
      integrations: [
        { integrationType: "jira", status: "active", configuration: { projects: [{ name: "Core", key: "CORE" }] } },
        { integrationType: "linear", status: "active", configuration: {} },
        { integrationType: "clickup", status: "active", configuration: { teams: [{ name: "C", id: "c1" }] } },
        { integrationType: "slack", status: "active", configuration: { channels: [{ name: "general", id: "C1" }] } },
      ],
      budgetCheck: { used: 0, budget: 0, usagePercent: 0, tier: "free", isTrialing: false },
      user: { fullName: "Test User", jobTitle: "Engineer" },
      userRole: "editor",
      pageContext: null,
      roomContext: null,
    });
    expect(out).toContain("Available Jira projects: Core (key: CORE)");
    for (const t of AGENT_TOOLS) expect(out).not.toContain(t);
    expect(out).not.toContain("AGENT ACTION RULES");
  });

  it("says the connected tools are read only and never describes an approval card", () => {
    const out = assembleSystemPrompt({
      workspaceContext,
      integrations: [],
      budgetCheck: { used: 0, budget: 0, usagePercent: 0, tier: "free", isTrialing: false },
      user: { fullName: "Test User", jobTitle: "Engineer" },
      userRole: "editor",
      pageContext: null,
      roomContext: null,
    });
    expect(out).toContain("CONNECTED TOOLS (read only");
    expect(out).not.toContain("AGENT CAPABILITIES");
    expect(out).not.toContain("PROPOSALS");
    expect(out).not.toContain("click Approve");
  });
});

// fails_when=the free edition offers Pace a Slack tool, or names Slack or ClickUp, which it cannot connect
describe("Pace without Slack (free edition)", () => {
  it("registers no Slack tool or skill", () => {
    expect(paceTools.map((t) => t.name)).not.toContain("search_slack_channels");
    expect(STATIC_SKILLS.map((s) => s.name)).not.toContain("slack");
  });

  it("names only the tools this edition connects when none is connected", () => {
    const out = assembleSystemPrompt({
      workspaceContext,
      integrations: [],
      budgetCheck: { used: 0, budget: 0, usagePercent: 0, tier: "free", isTrialing: false },
      user: { fullName: "Test User", jobTitle: "Engineer" },
      userRole: "editor",
      pageContext: null,
      roomContext: null,
    });
    expect(out).toContain("an external tool (Jira, Linear)");
    expect(out).not.toMatch(/slack|clickup/i);
  });
});

// fails_when=the free edition offers get_document_insights or a documents section with no uploads behind it
describe("Pace without documents (free edition)", () => {
  it("registers no document tool or skill and leaves documents out of the prompt", () => {
    expect(paceTools.map((t) => t.name)).not.toContain("get_document_insights");
    expect(STATIC_SKILLS.map((s) => s.name)).not.toContain("documents");
    const out = assembleSystemPrompt({
      workspaceContext,
      integrations: [],
      budgetCheck: { used: 0, budget: 0, usagePercent: 0, tier: "free", isTrialing: false },
      user: { fullName: "Test User", jobTitle: "Engineer" },
      userRole: "editor",
      pageContext: null,
      roomContext: null,
    });
    expect(out).not.toContain("get_document_insights");
    expect(out).not.toContain("DOCUMENT INTELLIGENCE");
    expect(out).toContain("CONNECTED APPS ARE LIVE");
  });
});
