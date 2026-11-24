import { isCloud } from "../../../test-support/edition";
// server/lib/integrations/catalog/catalog-store.test.ts
// Eng-review: self-seed unique catalog keys per test instead of relying on the
// global boot-seeded rows + mutating them (the shared-dev-DB flake class).
import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../../../db";
import { workspaces, users, integrations, integrationCatalog, githubInstallations } from "@shared/schema";
import { escapeLike, getIntegrationCatalogForWorkspace, getIntegrationCatalogCount } from "./catalog-store";

describe("escapeLike", () => {
  it("escapes a bare % so it is not a wildcard", () => {
    expect(escapeLike("50%")).toBe("50\\%");
  });

  it("escapes a bare _ so it is not a single-char wildcard", () => {
    expect(escapeLike("a_b")).toBe("a\\_b");
  });

  it("escapes a backslash so it does not act as the escape character itself", () => {
    expect(escapeLike("a\\b")).toBe("a\\\\b");
  });

  it("leaves a plain string untouched", () => {
    expect(escapeLike("plain search")).toBe("plain search");
  });
});

describe("getIntegrationCatalogForWorkspace", () => {
  let workspaceId: string;
  let userId: string;
  let keyA: string; // a supported_now native-style catalog row owned by this test
  let keyB: string; // a request_access composio-style catalog row owned by this test
  let keyC: string; // a surface_integration composio-style catalog row
  let keyD: string; // a coming_soon catalog row

  beforeEach(async () => {
    workspaceId = randomUUID();
    userId = randomUUID();
    const suffix = workspaceId.slice(-8);
    keyA = `test-a-${suffix}`;
    keyB = `test-b-${suffix}`;
    keyC = `test-c-${suffix}`;
    keyD = `test-d-${suffix}`;
    await db.insert(users).values({
      id: userId, email: `${userId}@t.com`, fullName: "T", status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: workspaceId, name: "T", slug: `t-${suffix}`, plan: "pro",
    } as any);
    await db.insert(integrationCatalog).values([
      { catalogKey: keyA, substrate: "native", displayName: "Test A", category: "productivity", status: "supported_now" },
      { catalogKey: keyB, substrate: "composio", displayName: "Test B", category: "crm", status: "request_access" },
    ] as any);
  });

  afterEach(async () => {
    delete process.env.PACE_CAPABILITY_SURFACE_ENABLED;
    await pool.query(`DELETE FROM integrations WHERE workspace_id = $1`, [workspaceId]);
    await pool.query(`DELETE FROM workspaces WHERE id = $1`, [workspaceId]);
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await pool.query(`DELETE FROM integration_catalog WHERE catalog_key = ANY($1::text[])`, [[keyA, keyB, keyC, keyD]]);
  });

  it("returns the test's catalog rows with connected=false when nothing is connected", async () => {
    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    const a = rows.find((r) => r.catalogKey === keyA);
    expect(a).toBeDefined();
    expect(a!.connected).toBe(false);
    expect(a!.status).toBe("supported_now");
    // substrate is NOT part of the wire DTO (positioning rule §12).
    expect((a as any).substrate).toBeUndefined();
  });

  it("marks a catalog entry connected when an active integration exists", async () => {
    await db.insert(integrations).values({
      workspaceId, integrationType: keyA, substrate: "native", credentials: {}, status: "active",
    } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    expect(rows.find((r) => r.catalogKey === keyA)!.connected).toBe(true);
    expect(rows.find((r) => r.catalogKey === keyB)!.connected).toBe(false);
  });

  it("does NOT mark connected for a disconnected (non-active) integration", async () => {
    await db.insert(integrations).values({
      workspaceId, integrationType: keyA, substrate: "native", credentials: {}, status: "disconnected",
    } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    expect(rows.find((r) => r.catalogKey === keyA)!.connected).toBe(false);
  });

  it("search escapes % and _ so a raw query string matches literally, not as a wildcard", async () => {
    // Neither "Test A" nor "Test B" contains a literal "%". Unescaped, ILIKE '%%%'
    // is an all-wildcard pattern and would match every row (including this
    // test's own keyA/keyB) instead of zero.
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, { search: "%" });
    expect(rows.find((r) => r.catalogKey === keyA)).toBeUndefined();
    expect(rows.find((r) => r.catalogKey === keyB)).toBeUndefined();
  });

  it("marks the github catalog entry connected via a githubInstallations row (App install, no integrations row)", async () => {
    const installationId = `test-install-${randomUUID()}`;
    await db.insert(githubInstallations).values({
      workspaceId,
      installationId,
      accountLogin: "test-org",
      accountType: "Organization",
    } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, { limit: 200 });
    const github = rows.filter((r) => r.catalogKey === "github");
    expect(github.length).toBe(1);
    expect(github[0]!.connected).toBe(true);
  });

  it("a workspace connected to github via BOTH integrations and githubInstallations still yields exactly one catalog row", async () => {
    const installationId = `test-install-${randomUUID()}`;
    await db.insert(integrations).values({
      workspaceId, integrationType: "github", substrate: "native", credentials: {}, status: "active",
    } as any);
    await db.insert(githubInstallations).values({
      workspaceId,
      installationId,
      accountLogin: "test-org",
      accountType: "Organization",
    } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, { limit: 200 });
    const github = rows.filter((r) => r.catalogKey === "github");
    expect(github.length).toBe(1);
    expect(github[0]!.connected).toBe(true);
  });

  it("filters by status and category, and honors search + limit", async () => {
    const onlyCrm = await getIntegrationCatalogForWorkspace(workspaceId, { category: "crm" });
    expect(onlyCrm.find((r) => r.catalogKey === keyB)).toBeDefined();
    expect(onlyCrm.find((r) => r.catalogKey === keyA)).toBeUndefined();

    const onlySupported = await getIntegrationCatalogForWorkspace(workspaceId, { status: "supported_now" });
    expect(onlySupported.find((r) => r.catalogKey === keyA)).toBeDefined();
    expect(onlySupported.find((r) => r.catalogKey === keyB)).toBeUndefined();

    const searched = await getIntegrationCatalogForWorkspace(workspaceId, { search: "Test B" });
    expect(searched.find((r) => r.catalogKey === keyB)).toBeDefined();
    expect(searched.find((r) => r.catalogKey === keyA)).toBeUndefined();

    const capped = await getIntegrationCatalogForWorkspace(workspaceId, { limit: 1 });
    expect(capped.length).toBe(1);
  });

  it("getIntegrationCatalogCount counts matching rows honoring filters", async () => {
    const all = await getIntegrationCatalogCount(workspaceId);
    const crm = await getIntegrationCatalogCount(workspaceId, { category: "crm" });
    expect(all).toBeGreaterThanOrEqual(2);   // keyA + keyB seeded in beforeEach
    expect(crm).toBeGreaterThanOrEqual(1);   // keyB is crm
    expect(crm).toBeLessThanOrEqual(all);
  });

  it("flag OFF → connected entry omits capability keys (Browse parity)", async () => {
    delete process.env.PACE_CAPABILITY_SURFACE_ENABLED;
    await db.insert(integrations).values({ workspaceId, integrationType: keyB, substrate: "composio", credentials: {}, status: "active" } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    const b = rows.find((r) => r.catalogKey === keyB)!;
    expect(b.connected).toBe(true);
    expect(b).not.toHaveProperty("capabilities");
    expect(b).not.toHaveProperty("deriveState");
    expect(b).not.toHaveProperty("connectedIntegrationId");
    expect(b).not.toHaveProperty("suggestedPrompt");
  });

  it.runIf(isCloud)("flag ON + connected → entry carries connectedIntegrationId + capabilities + deriveState", async () => {
    process.env.PACE_CAPABILITY_SURFACE_ENABLED = "true";
    await db.update(integrationCatalog).set({
      supportedActions: [{ paceToolName: "x_get_tasks", composioActionName: "X_GET_TASKS", template: "getRecord", description: "List tasks", parallelSafe: false, requiresApproval: false, displayLabel: "tasks" }],
      actionsDerivedAt: new Date(),
    } as any).where(eq(integrationCatalog.catalogKey, keyB));
    await db.insert(integrations).values({ workspaceId, integrationType: keyB, substrate: "composio", credentials: {}, status: "active" } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    const b = rows.find((r) => r.catalogKey === keyB)!;
    expect(b.capabilities).toEqual(["tasks"]);
    expect(b.deriveState).toBe("ready");
    expect(b.connectedIntegrationId).toBeTruthy();
  });

  it("connectedOnly:true → only connected rows returned", async () => {
    await db.insert(integrations).values({ workspaceId, integrationType: keyA, substrate: "native", credentials: {}, status: "active" } as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, { connectedOnly: true });
    expect(rows.find((r) => r.catalogKey === keyA)).toBeDefined();
    expect(rows.find((r) => r.catalogKey === keyB)).toBeUndefined();
  });

  it("connectable:true returns only connectable statuses in the list", async () => {
    // Seed a surface_integration row so we have all three tiers: supported_now (keyA),
    // surface_integration (keyC), and request_access (keyB) — all seeded for this workspace key set.
    await db.insert(integrationCatalog).values([
      { catalogKey: keyC, substrate: "composio", displayName: "Test C", category: "other", status: "surface_integration" },
    ] as any);
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, { connectable: true, limit: 200 });
    const statuses = new Set(rows.map((r) => r.status));
    expect(statuses.has("request_access")).toBe(false);
    expect(statuses.has("coming_soon")).toBe(false);
    // count is unaffected by connectable (mirrors connectedOnly)
    const total = await getIntegrationCatalogCount(workspaceId, {});
    expect(total).toBeGreaterThanOrEqual(rows.length);
  });

  it("orders deep(0) -> surface(1) -> request_access(2) -> coming_soon(3) (D12)", async () => {
    // Insert all four status tiers with distinct keys; names chosen so alpha order
    // can't accidentally mask a priority-order failure (all prefixed the same way).
    await db.insert(integrationCatalog).values([
      { catalogKey: keyC, substrate: "composio", displayName: "Test C", category: "other", status: "surface_integration" },
      { catalogKey: keyD, substrate: "composio", displayName: "Test D", category: "other", status: "coming_soon" },
    ] as any);

    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    const positions = [keyA, keyC, keyB, keyD].map((k) =>
      rows.findIndex((r) => r.catalogKey === k),
    );
    // Each key must appear in the result set.
    for (const pos of positions) {
      expect(pos).toBeGreaterThanOrEqual(0);
    }
    // supported_now (keyA) < surface_integration (keyC) < request_access (keyB) < coming_soon (keyD).
    expect(positions[0]).toBeLessThan(positions[1]); // supported_now before surface_integration
    expect(positions[1]).toBeLessThan(positions[2]); // surface_integration before request_access
    expect(positions[2]).toBeLessThan(positions[3]); // request_access before coming_soon
  });
});
