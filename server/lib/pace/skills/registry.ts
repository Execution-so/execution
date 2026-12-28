import * as storage from "../../../storage";
import { isComposioToolsEnabled } from "../composio-tools-flag";
import { paceAgent, paceDecisions, paceDocuments, paceMemory, paceSlack, paceWatches } from "../../../edition-pace";
import { composioSkills } from "../../../edition-apps";

/** Agent action tool names, or none in an edition without agent actions. */
const acts = (...names: string[]) => (paceAgent ? names : []);

export type SkillName =
  | "core" | "okr-strategy" | "jira" | "linear"
  | "clickup" | "slack" | "github" | "documents"
  | `composio:${string}`;            // dynamic per-app skills

/** OAuth integration types live in integrationTypeEnum; github is the App. */
export type IntegrationGate =
  | { kind: "oauth"; type: "jira" | "linear" | "clickup" | "slack" }
  | { kind: "github" }
  | { kind: "composio"; catalogKey: string };

export interface PaceSkill {
  name: SkillName;
  oneLiner: string;            // action/keyword-rich; drives routing + future retrieval
  toolNames: string[];         // tools injected when this skill loads
  alwaysOn?: boolean;          // core: never lazy, never listed in the index
  gate?: IntegrationGate;      // undefined => always available (no connection needed)
}

export const STATIC_SKILLS: PaceSkill[] = ([
  {
    name: "core",
    alwaysOn: true,
    oneLiner: "(always available) strategy reads + workflow control",
    toolNames: [
      "get_current_focus", "get_plan_details", "get_kr_details",
      "get_recent_checkins", "get_drift_findings", "list_tasks",
      "plan_workflow", "update_step", "load_skill",
      // Phase 1 Integration Intelligence:
      "note_integration_knowledge", "recall_integration_knowledge",
      ...(paceDecisions?.tools.map((t) => t.name) ?? []),
      ...(paceMemory?.tools.map((t) => t.name) ?? []),
      // Core, not okr-strategy: "watch X" reads like a status question, and a
      // turn that never loads okr-strategy never sees the tool (2026-11-16, prod).
      ...(paceWatches?.tools.map((t) => t.name) ?? []),
    ],
  },
  {
    name: "okr-strategy",
    oneLiner: "create/update OKRs, initiatives, check-ins, decisions; invite teammates",
    toolNames: [
      "create_okr", "create_initiative", "create_task", "update_okr_status",
      ...acts("auto_checkin"), "capture_decision", "check_plan_overlap", "invite_team_member",
    ],
  },
  { name: "jira", gate: { kind: "oauth", type: "jira" },
    oneLiner: paceAgent ? "search Jira issues, create Jira issues" : "search Jira issues",
    toolNames: ["search_jira_issues", ...acts("jira_create_issues")] },
  { name: "linear", gate: { kind: "oauth", type: "linear" },
    oneLiner: paceAgent ? "search Linear issues, create Linear issues" : "search Linear issues",
    toolNames: ["search_linear_issues", ...acts("linear_create_issues")] },
  { name: "clickup", gate: { kind: "oauth", type: "clickup" },
    oneLiner: "create ClickUp tasks",
    toolNames: acts("clickup_create_tasks") },
  { name: "slack", gate: { kind: "oauth", type: "slack" },
    oneLiner: "search channels, send messages and DMs",
    toolNames: [...(paceSlack?.tools.map((t) => t.name) ?? []), ...acts("slack_send_message", "slack_send_dm")] },
  { name: "github", gate: { kind: "github" },
    oneLiner: "search PRs & commits, repo velocity, initiative dev activity",
    toolNames: [
      "search_github_prs", "search_github_commits",
      "get_initiative_github_activity", "get_github_velocity_summary",
    ] },
  { name: "documents",
    oneLiner: "search uploaded docs and extracted insights",
    toolNames: paceDocuments ? ["get_document_insights"] : [] },
] satisfies PaceSkill[]).filter((s) => s.toolNames.length > 0); // ClickUp, Slack and documents empty out in the free edition

export function coreToolNames(): string[] {
  const core = STATIC_SKILLS.find((s) => s.alwaysOn);
  if (!core) throw new Error("Skill registry invariant violated: no alwaysOn core skill");
  return core.toolNames;
}

export function allSkillToolNames(): string[] {
  return STATIC_SKILLS.flatMap((s) => s.toolNames);
}

/** The lazy (non-core) skills, in declaration order. */
export function lazySkills(): PaceSkill[] {
  return STATIC_SKILLS.filter((s) => !s.alwaysOn);
}

/** True when the load_skill mechanism is enabled for this deploy. Default OFF. */
export function isLoadSkillEnabled(): boolean {
  return process.env.PACE_LOAD_SKILL_ENABLED === "true";
}

/**
 * Lazy (load_skill) mode for one workspace's turn (F4 PR C). On when either
 * deploy flag is on (Composio tools only reach the model in lazy mode), and on
 * for an openai-compat provider: R1 (2026-06-04) found all-in-context cheaper
 * only because Anthropic caches the tool schemas, and those providers do not.
 * An unreadable policy answers false; getModelClient raises the real error
 * inside the turn, where the route can report it.
 */
export async function isLazySkillsForWorkspace(workspaceId: string): Promise<boolean> {
  if (isLoadSkillEnabled() || isComposioToolsEnabled()) return true;
  try {
    const { readWorkspaceModelConfig } = await import("../../ai/policy-store");
    const { policy } = await readWorkspaceModelConfig(workspaceId);
    return policy?.provider.kind === "openai-compat";
  } catch {
    return false;
  }
}

/**
 * Resolve the skills available to a workspace: core + always-available lazy
 * skills + connected integration skills. CHEAP LOCAL gates only (no live
 * external API). Fails OPEN to the full static set on resolution error (D2).
 */
export async function getWorkspaceSkills(workspaceId: string): Promise<PaceSkill[]> {
  try {
    const out: PaceSkill[] = [];
    for (const skill of STATIC_SKILLS) {
      if (!skill.gate) { out.push(skill); continue; }
      const connected =
        skill.gate.kind === "github"
          ? !!(await storage.getGithubInstallationByWorkspace(workspaceId))
          : skill.gate.kind === "oauth"
            ? await storage.isNativeIntegrationConnected(workspaceId, skill.gate.type) // a Composio row gets composio:<app>
            : false; // composio gates are never on STATIC_SKILLS
      if (connected) out.push(skill);
    }
    out.push(...(await composioSkills(workspaceId))); // [] unless Composio tools are on
    return out;
  } catch (err) {
    console.warn("[getWorkspaceSkills] skill gate resolution failed, failing open:", err);
    return [...STATIC_SKILLS]; // fail-open (D2)
  }
}
