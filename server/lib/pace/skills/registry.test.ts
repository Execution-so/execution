import { isCloud } from "../../../test-support/edition";
import { describe, it, expect, vi, afterEach } from "vitest";

// invite-team-member tool transitively imports server/lib/auth.ts, which has
// a module-load boot guard requiring JWT_SECRET. Stub it so the registry can
// be imported in a unit-test environment without env vars.
vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_stub"),
  getInvitationExpiry: vi.fn(() => new Date("2026-12-31T00:00:00.000Z")),
}));

const readConfigMock = vi.fn();
vi.mock("../../ai/policy-store", () => ({
  readWorkspaceModelConfig: (...args: unknown[]) => readConfigMock(...args),
}));

import {
  STATIC_SKILLS, coreToolNames, allSkillToolNames, getWorkspaceSkills, isLazySkillsForWorkspace,
} from "./registry";
import { paceTools } from "../tools/index";
import * as storage from "../../../storage";

afterEach(() => vi.restoreAllMocks());

describe("getWorkspaceSkills", () => {
  it.runIf(isCloud)("includes core, okr-strategy, documents always; gates integrations on connection", async () => {
    vi.spyOn(storage, "isNativeIntegrationConnected").mockImplementation(
      async (_ws: string, type: string) => type === "linear",
    );
    vi.spyOn(storage, "getGithubInstallationByWorkspace").mockResolvedValue(undefined as any);

    const skills = await getWorkspaceSkills("ws1");
    const names = skills.map((s) => s.name);

    expect(names).toEqual(expect.arrayContaining(["core", "okr-strategy", "documents", "linear"]));
    expect(names).not.toContain("jira");   // not connected
    expect(names).not.toContain("github"); // no installation
  });

  it("includes github when an installation row exists", async () => {
    vi.spyOn(storage, "isNativeIntegrationConnected").mockResolvedValue(false);
    vi.spyOn(storage, "getGithubInstallationByWorkspace").mockResolvedValue({ id: "i1" } as any);

    const names = (await getWorkspaceSkills("ws1")).map((s) => s.name);
    expect(names).toContain("github");
  });

  it.runIf(isCloud)("fails OPEN to the full static skill set when resolution throws", async () => {
    vi.spyOn(storage, "isNativeIntegrationConnected").mockRejectedValue(new Error("db down"));
    vi.spyOn(storage, "getGithubInstallationByWorkspace").mockRejectedValue(new Error("db down"));

    const names = (await getWorkspaceSkills("ws1")).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(
      ["core", "okr-strategy", "jira", "linear", "clickup", "slack", "github", "documents"],
    ));
  });
});

describe("isLazySkillsForWorkspace (F4 PR C)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    readConfigMock.mockReset();
  });
  const policy = (kind: "anthropic" | "openai-compat") => ({
    policy: { deploymentMode: "byok", provider: { kind, baseUrl: null }, models: { interface: null, engine: null } },
    byokProviderKey: "k",
  });

  it("is off for an Anthropic workspace when both global flags are off (prompt caching makes all-in-context cheaper)", async () => {
    vi.stubEnv("PACE_LOAD_SKILL_ENABLED", "");
    vi.stubEnv("PACE_COMPOSIO_TOOLS_ENABLED", "");
    readConfigMock.mockResolvedValue(policy("anthropic"));
    expect(await isLazySkillsForWorkspace("ws1")).toBe(false);
  });

  it("is on for an openai-compat workspace even with both global flags off (no Anthropic prompt cache)", async () => {
    vi.stubEnv("PACE_LOAD_SKILL_ENABLED", "");
    vi.stubEnv("PACE_COMPOSIO_TOOLS_ENABLED", "");
    readConfigMock.mockResolvedValue(policy("openai-compat"));
    expect(await isLazySkillsForWorkspace("ws1")).toBe(true);
  });

  it("stays on for an Anthropic workspace while Composio tools are enabled (mandatory-lazy, today's prod)", async () => {
    vi.stubEnv("PACE_LOAD_SKILL_ENABLED", "");
    vi.stubEnv("PACE_COMPOSIO_TOOLS_ENABLED", "true");
    readConfigMock.mockResolvedValue(policy("anthropic"));
    expect(await isLazySkillsForWorkspace("ws1")).toBe(true);
  });

  it("is off for a workspace with no stored policy", async () => {
    vi.stubEnv("PACE_LOAD_SKILL_ENABLED", "");
    vi.stubEnv("PACE_COMPOSIO_TOOLS_ENABLED", "");
    readConfigMock.mockResolvedValue({ policy: null, byokProviderKey: null });
    expect(await isLazySkillsForWorkspace("ws1")).toBe(false);
  });

  it("falls back to off when the policy is unreadable (getModelClient raises the real error inside the turn)", async () => {
    vi.stubEnv("PACE_LOAD_SKILL_ENABLED", "");
    vi.stubEnv("PACE_COMPOSIO_TOOLS_ENABLED", "");
    readConfigMock.mockRejectedValue(new Error("model policy is unreadable"));
    expect(await isLazySkillsForWorkspace("ws1")).toBe(false);
  });
});

describe("skill registry integrity", () => {
  it("maps every registered tool to exactly one skill (plus load_skill in core)", () => {
    const registered = new Set(paceTools.map((t) => t.name));
    registered.add("load_skill"); // load_skill is in core's toolNames; its handler/registration lands in a later task. Once registered in paceTools this add becomes a harmless no-op (the exact-coverage assertion below still holds).

    const owned = allSkillToolNames(); // flat list across all skills
    // No duplicates: a tool belongs to exactly one skill.
    expect(owned.length).toBe(new Set(owned).size);
    // Exact coverage: skill membership === registered tools (+ load_skill).
    expect(new Set(owned)).toEqual(registered);
  });

  it("core is always-on and contains load_skill + the internal strategy reads", () => {
    expect(coreToolNames()).toEqual(
      expect.arrayContaining([
        "get_current_focus", "get_plan_details", "get_kr_details",
        "get_recent_checkins", "get_drift_findings",
        "plan_workflow", "update_step", "load_skill",
      ]),
    );
  });

  // protects=create_watch_rule needs no load_skill (a "watch X" turn reads as a status question and never loads okr-strategy);
  // fails_when=the tool moves back into a lazy skill
  it.runIf(isCloud)("offers create_watch_rule in core, not in a lazy skill", () => {
    expect(coreToolNames()).toContain("create_watch_rule");
    expect(STATIC_SKILLS.filter((s) => !s.alwaysOn).flatMap((s) => s.toolNames)).not.toContain("create_watch_rule");
  });
});
