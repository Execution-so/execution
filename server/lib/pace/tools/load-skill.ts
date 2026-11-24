import type { PaceTool, ToolContext, LoadSkillSentinel } from "./types";
import type { PaceSkill } from "../skills/registry";
import { recallIntegrationKnowledgeRows, formatRecalledKnowledge } from "../knowledge/recall-knowledge";

export const loadSkillTool: PaceTool<{ skills: string[] }, LoadSkillSentinel> = {
  name: "load_skill",
  description:
    "Load one or more skills to make their tools available on your NEXT step. " +
    "IMPORTANT: you cannot use a loaded tool in the same step — call load_skill, " +
    "then use the tools in a subsequent step. " +
    "Pass skill names from the AVAILABLE SKILLS list, e.g. { skills: ['jira','linear'] }.",
  inputSchema: {
    type: "object",
    properties: {
      skills: { type: "array", items: { type: "string" }, description: "Skill names to load." },
    },
    required: ["skills"],
  },
  requiresApproval: false,
  async handler(input, ctx: ToolContext): Promise<LoadSkillSentinel> {
    const requested = Array.isArray(input?.skills) ? input.skills : [];
    // Loadable = lazy skills in this workspace's resolved registry (core is implicit).
    const loadable = (ctx.skillRegistry ?? []).filter((s) => !s.alwaysOn);
    const byName = new Map<string, PaceSkill>(loadable.map((s) => [s.name, s]));

    const matched = requested.filter((n) => byName.has(n));
    const unknown = requested.filter((n) => !byName.has(n));

    if (unknown.length > 0) {
      return {
        status: "unavailable",
        requested,
        available: loadable.map((s) => s.name),
        summary: `These skills aren't available: ${unknown.join(", ")}. ` +
          `Available: ${loadable.map((s) => s.name).join(", ") || "(none)"}.`,
      };
    }

    const toolNames = matched.flatMap((n) => byName.get(n)!.toolNames);

    // Composio skills carry gate.catalogKey — prepend recalled knowledge to the
    // summary so the next step has the app's learnings. Native skills untouched.
    // Fail-open: a recall error never blocks the load.
    let knowledgePrefix = "";
    const composioMatches = matched
      .map((n) => byName.get(n)!)
      .filter((s): s is PaceSkill & { gate: { kind: "composio"; catalogKey: string } } =>
        s.gate?.kind === "composio");
    for (const s of composioMatches) {
      try {
        const catalogKey = s.gate.catalogKey;
        // Fetch one past the cap: an 11th row means the list is truncated, and
        // without a marker the model reads the 10 as complete (prod, 2026-10-15).
        const rows = await recallIntegrationKnowledgeRows({
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          integrationType: catalogKey,
          limit: 11,
        });
        const formatted = formatRecalledKnowledge(rows.slice(0, 10));
        if (formatted) knowledgePrefix += `Known about ${catalogKey}: ${formatted}. `;
        if (rows.length > 10) {
          knowledgePrefix += `More ${catalogKey} items are saved: call recall_integration_knowledge with integrationType "${catalogKey}" for the full list. `;
        }
      } catch (err) {
        console.warn("[load_skill] recall failed (fail-open):", err);
      }
    }

    return {
      status: "loaded",
      skills: matched,
      toolNames,
      summary: (knowledgePrefix + (matched.length ? `Loaded: ${matched.join(", ")}.` : "No skills requested.")).trim(),
    };
  },
};
