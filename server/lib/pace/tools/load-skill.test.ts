import { isCloud } from "../../../test-support/edition";
import { describe, it, expect, vi } from "vitest";
import { loadSkillTool } from "./load-skill";
import { STATIC_SKILLS } from "../skills/registry";
import type { ToolContext } from "./types";

const recallRowsMock = vi.fn();
// Mock ONLY the DB-backed query; let the real (pure) formatRecalledKnowledge run so a
// change to the formatter is exercised by these tests rather than masked by a re-impl.
vi.mock("../knowledge/recall-knowledge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../knowledge/recall-knowledge")>();
  return { ...actual, recallIntegrationKnowledgeRows: (...a: unknown[]) => recallRowsMock(...a) };
});

const ctx = (): ToolContext => ({
  workspaceId: "ws1", userId: "u1", userRole: "owner", conversationId: "c1",
  auditActor: { userId: "u1" },
  skillRegistry: STATIC_SKILLS.filter((s) => ["core", "linear", "documents"].includes(s.name)),
});

describe("load_skill handler", () => {
  it("returns loaded with the skill's tool names for a valid skill", async () => {
    const out: any = await loadSkillTool.handler({ skills: ["linear"] }, ctx());
    expect(out.status).toBe("loaded");
    expect(out.skills).toEqual(["linear"]);
    const linearSkill = STATIC_SKILLS.find((s) => s.name === "linear")!;
    expect(out.toolNames).toEqual(linearSkill.toolNames);
  });

  it.runIf(isCloud)("returns unavailable + available[] for an unknown or disconnected skill", async () => {
    const out: any = await loadSkillTool.handler({ skills: ["jira"] }, ctx());
    expect(out.status).toBe("unavailable");
    expect(out.requested).toEqual(["jira"]);
    expect(out.available).toEqual(expect.arrayContaining(["linear", "documents"]));
    expect(out.available).not.toContain("core"); // core is implicit, not loadable
  });

  it("is idempotent on empty input", async () => {
    const out: any = await loadSkillTool.handler({ skills: [] }, ctx());
    expect(out.status).toBe("loaded");
    expect(out.toolNames).toEqual([]);
  });

  it("returns unavailable if ANY requested skill is unknown (strict, all-or-nothing)", async () => {
    const out: any = await loadSkillTool.handler({ skills: ["linear", "jira"] }, ctx());
    expect(out.status).toBe("unavailable");
    expect(out.requested).toEqual(["linear", "jira"]);
  });
});

describe("load_skill composio recall prepend", () => {
  it("prepends recalled knowledge to summary when loading a composio skill", async () => {
    recallRowsMock.mockResolvedValue([{ knowledgeKey: "deal_stage", knowledgeValue: "use 'qualified'" }]);
    const ctx = {
      workspaceId: "ws-1", userId: "u-1",
      skillRegistry: [{ name: "composio:hubspot", alwaysOn: false, toolNames: ["hubspot_x"], gate: { kind: "composio", catalogKey: "hubspot" } }],
    } as any;
    const out: any = await loadSkillTool.handler({ skills: ["composio:hubspot"] }, ctx);
    expect(out.status).toBe("loaded");
    expect(out.summary).toContain("deal_stage");
  });

  it("marks a truncated knowledge list and points to recall_integration_knowledge", async () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({ knowledgeKey: `db_${i}`, knowledgeValue: `Database ${i}` }));
    const ctx = {
      workspaceId: "ws-1", userId: "u-1",
      skillRegistry: [{ name: "composio:notion", alwaysOn: false, toolNames: ["notion_x"], gate: { kind: "composio", catalogKey: "notion" } }],
    } as any;

    recallRowsMock.mockResolvedValue(rows);
    const out: any = await loadSkillTool.handler({ skills: ["composio:notion"] }, ctx);
    expect(out.summary).toContain("db_9");
    expect(out.summary).not.toContain("db_10");
    expect(out.summary).toContain('call recall_integration_knowledge with integrationType "notion"');

    recallRowsMock.mockResolvedValue(rows.slice(0, 10));
    const full: any = await loadSkillTool.handler({ skills: ["composio:notion"] }, ctx);
    expect(full.summary).not.toContain("recall_integration_knowledge");
  });

  it("does NOT call recall for a native skill", async () => {
    recallRowsMock.mockClear();
    const ctx = {
      workspaceId: "ws-1", userId: "u-1",
      skillRegistry: [{ name: "jira", alwaysOn: false, toolNames: ["search_jira_issues"], gate: { kind: "oauth", type: "jira" } }],
    } as any;
    await loadSkillTool.handler({ skills: ["jira"] }, ctx);
    expect(recallRowsMock).not.toHaveBeenCalled();
  });

  it("fails open: a recall error still returns the loaded skill", async () => {
    recallRowsMock.mockRejectedValue(new Error("db down"));
    const ctx = {
      workspaceId: "ws-1", userId: "u-1",
      skillRegistry: [{ name: "composio:hubspot", alwaysOn: false, toolNames: ["hubspot_x"], gate: { kind: "composio", catalogKey: "hubspot" } }],
    } as any;
    const out: any = await loadSkillTool.handler({ skills: ["composio:hubspot"] }, ctx);
    expect(out.status).toBe("loaded");
  });
});
