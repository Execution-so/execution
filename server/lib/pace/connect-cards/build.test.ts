import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { db, pool } from "../../../db";
import { workspaces, users, integrations, githubInstallations } from "@shared/schema";
import { buildConnectCards } from "./build";

/**
 * Phase 2A buildConnectCards unit tests.
 *
 * Uses the real Postgres db (catalog rows already seeded by Phase 1 T12).
 * Each test creates a fresh workspace + (optionally) integrations rows so
 * the integration_catalog NOT EXISTS join behaves deterministically.
 */
describe("buildConnectCards", () => {
  let workspaceId: string;
  let userId: string;

  // Module-level tracking arrays reset each test by afterEach.
  let trackedWorkspaceIds: string[] = [];
  let trackedUserIds: string[] = [];
  let trackedCatalogKeys: string[] = [];

  /** Insert a throwaway composio catalog row (unique key, so no shared global row is touched). */
  async function seedComposioCatalogRow(toolName: string): Promise<string> {
    const key = `zz-cc-${randomUUID().slice(-8)}`;
    trackedCatalogKeys.push(key);
    await pool.query(
      `INSERT INTO integration_catalog (catalog_key, substrate, display_name, category, status, logo_url, capability_blurb, supported_actions)
       VALUES ($1, 'composio', 'ZZ Test App', 'productivity', 'supported_now', 'https://logo.test/zz.svg', 'Pace can read ZZ pages', $2::jsonb)`,
      [key, JSON.stringify([{
        paceToolName: toolName, composioActionName: "ZZ_SEARCH", template: "searchRecords",
        description: "Search ZZ", parallelSafe: true, requiresApproval: false, displayLabel: "ZZ search",
      }])],
    );
    return key;
  }

  beforeEach(async () => {
    workspaceId = randomUUID();
    userId = randomUUID();
    trackedWorkspaceIds = [workspaceId];
    trackedUserIds = [userId];
    await db.insert(users).values({
      id: userId, email: `${userId}@t.com`,
      fullName: "T", status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: workspaceId, name: "T",
      slug: `t-${workspaceId.slice(-8)}`, plan: "pro",
    } as any);
  });

  afterEach(async () => {
    // Delete in FK-reverse order: integrations → workspaces → users.
    if (trackedWorkspaceIds.length > 0) {
      await pool.query(
        `DELETE FROM integrations WHERE workspace_id = ANY($1::text[])`,
        [trackedWorkspaceIds],
      );
      await pool.query(
        `DELETE FROM workspaces WHERE id = ANY($1::text[])`,
        [trackedWorkspaceIds],
      );
    }
    if (trackedUserIds.length > 0) {
      await pool.query(
        `DELETE FROM users WHERE id = ANY($1::text[])`,
        [trackedUserIds],
      );
    }
    if (trackedCatalogKeys.length > 0) {
      await pool.query(`DELETE FROM integration_catalog WHERE catalog_key = ANY($1::text[])`, [trackedCatalogKeys]);
    }
    trackedWorkspaceIds = [];
    trackedUserIds = [];
    trackedCatalogKeys = [];
  });

  it("empty toolResults → []", async () => {
    const result = await buildConnectCards({ workspaceId, toolResults: [] });
    expect(result).toEqual([]);
  });

  it("single read-tool unavailable for linear → 1 card with catalog metadata", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "search_linear_issues", result: { status: "unavailable", reason: "Linear is not connected for this workspace." } },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0].integrationType).toBe("linear");
    expect(result[0].displayName).toBe("Linear");
    expect(result[0].capabilityBlurb).toMatch(/Linear/i);
  });

  it("lazy-mode load_skill unavailable → emits cards for each requested integration", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        {
          name: "load_skill",
          result: {
            status: "unavailable",
            requested: ["linear", "jira"],
            available: ["okr-strategy", "documents"],
            summary: "Some skills are not available - linear, jira",
          },
        },
      ],
    });
    expect(result).toHaveLength(2);
    const types = result.map((r) => r.integrationType).sort();
    expect(types).toEqual(["jira", "linear"]);
  });

  it("duplicate-dedupe - 2 linear tool failures → 1 card", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "search_linear_issues", result: { status: "unavailable", reason: "not connected" } },
        { name: "linear_create_issues", result: { status: "unavailable", reason: "not connected" } },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0].integrationType).toBe("linear");
  });

  it("integration already connected → filtered out by NOT EXISTS join", async () => {
    await db.insert(integrations).values({
      id: randomUUID(), workspaceId, integrationType: "linear",
      credentials: { access_token: "tok" }, configuration: {},
      status: "active",
    } as any);

    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "search_linear_issues", result: { status: "unavailable", reason: "stale" } },
      ],
    });
    expect(result).toEqual([]);
  });

  it("native allow-list rejects clickup even if a tool emits one", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        {
          name: "load_skill",
          result: {
            status: "unavailable",
            requested: ["clickup"],
            available: [],
            summary: "clickup unavailable",
          },
        },
      ],
    });
    expect(result).toEqual([]);
  });

  // ── GitHub (Phase 2A.1): connected = a github_installations row of THIS workspace ──

  const githubReadTool = { name: "search_github_prs", result: { status: "unavailable", reason: "GitHub is not connected to this workspace." } };
  const githubLoadSkill = {
    name: "load_skill",
    result: { status: "unavailable", requested: ["github"], available: ["okr-strategy"], summary: "Some skills are not available - github" },
  };
  const installGithub = (wsId: string) =>
    db.insert(githubInstallations).values({
      workspaceId: wsId, installationId: `inst-${randomUUID()}`, accountLogin: "acme", accountType: "Organization",
    });

  it.each([
    ["read tool", githubReadTool],
    ["lazy load_skill", githubLoadSkill],
  ])("github not installed, %s → 1 github card", async (_path, entry) => {
    const result = await buildConnectCards({ workspaceId, toolResults: [entry] });
    expect(result.map((r) => [r.integrationType, r.displayName])).toEqual([["github", "GitHub"]]);
  });

  it("github installed in this workspace → no card on either path", async () => {
    await installGithub(workspaceId);
    const result = await buildConnectCards({ workspaceId, toolResults: [githubReadTool, githubLoadSkill] });
    expect(result).toEqual([]);
  });

  it("cross-workspace isolation - workspace B's GitHub installation doesn't suppress workspace A's card", async () => {
    const wsB = randomUUID();
    trackedWorkspaceIds.push(wsB);
    await db.insert(workspaces).values({ id: wsB, name: "B", slug: `b-${wsB.slice(-8)}`, plan: "pro" } as any);
    await installGithub(wsB);

    const result = await buildConnectCards({ workspaceId, toolResults: [githubReadTool] });
    expect(result.map((r) => r.integrationType)).toEqual(["github"]);
    // And the installed workspace itself gets none.
    expect(await buildConnectCards({ workspaceId: wsB, toolResults: [githubReadTool] })).toEqual([]);
  });

  it("read-tool ok results are ignored", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "search_linear_issues", result: { status: "ok", data: [] } },
      ],
    });
    expect(result).toEqual([]);
  });

  it("unrecognized tool name → no card (gate not in STATIC_SKILLS)", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "some_unknown_future_tool", result: { status: "unavailable", reason: "x" } },
      ],
    });
    expect(result).toEqual([]);
  });

  it("cross-workspace isolation - workspace B's integrations row doesn't suppress workspace A's card", async () => {
    const wsB = randomUUID();
    trackedWorkspaceIds.push(wsB);
    await db.insert(workspaces).values({
      id: wsB, name: "B", slug: `b-${wsB.slice(-8)}`, plan: "pro",
    } as any);
    await db.insert(integrations).values({
      id: randomUUID(), workspaceId: wsB, integrationType: "linear",
      credentials: { access_token: "tok" }, configuration: {},
      status: "active",
    } as any);

    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "search_linear_issues", result: { status: "unavailable", reason: "not connected" } },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0].integrationType).toBe("linear");
  });

  it("orders results by tool-mention order in toolResults", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "search_linear_issues", result: { status: "unavailable", reason: "x" } },
        { name: "search_jira_issues", result: { status: "unavailable", reason: "x" } },
      ],
    });
    // Mention order, not catalog or alphabetical order. Both tools exist in every edition.
    expect(result.map((r) => r.integrationType)).toEqual(["linear", "jira"]);
  });

  // ── Composio apps (post-#197: the sentinel carries `summary`, not `reason`) ──

  it("composio read-tool sentinel ({summary}) → card for the catalog row that owns the tool name", async () => {
    const key = await seedComposioCatalogRow("zz_search_pages");
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        { name: "zz_search_pages", result: { status: "unavailable", summary: `${key} connection has expired. Reconnect it in Settings → Integrations.` } },
      ],
    });
    expect(result).toEqual([
      { integrationType: key, displayName: "ZZ Test App", capabilityBlurb: "Pace can read ZZ pages", logoUrl: `/api/integration-logos/${key}` },
    ]);
  });

  it("lazy-mode load_skill unavailable for composio:<key> → card for that catalog key", async () => {
    const key = await seedComposioCatalogRow("zz_search_pages");
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        {
          name: "load_skill",
          result: { status: "unavailable", requested: [`composio:${key}`], available: [], summary: "not available" },
        },
      ],
    });
    expect(result.map((r) => r.integrationType)).toEqual([key]);
  });

  it("composio app whose integrations row is 'error' (expired) still gets a card (reconnect path)", async () => {
    const key = await seedComposioCatalogRow("zz_search_pages");
    await db.insert(integrations).values({
      id: randomUUID(), workspaceId, integrationType: key, substrate: "composio",
      credentials: {}, configuration: {}, status: "error",
    } as any);
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [{ name: "zz_search_pages", result: { status: "unavailable", summary: "expired" } }],
    });
    expect(result.map((r) => r.integrationType)).toEqual([key]);
  });

  it("composio app already active → no card", async () => {
    const key = await seedComposioCatalogRow("zz_search_pages");
    await db.insert(integrations).values({
      id: randomUUID(), workspaceId, integrationType: key, substrate: "composio",
      credentials: {}, configuration: {}, status: "active",
    } as any);
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [{ name: "zz_search_pages", result: { status: "unavailable", summary: "stale" } }],
    });
    expect(result).toEqual([]);
  });

  it("composio: prefix cannot smuggle a native key (github) past the allow-list", async () => {
    const result = await buildConnectCards({
      workspaceId,
      toolResults: [
        {
          name: "load_skill",
          result: { status: "unavailable", requested: ["composio:github", "composio:clickup"], available: [], summary: "x" },
        },
      ],
    });
    expect(result).toEqual([]);
  });
});
