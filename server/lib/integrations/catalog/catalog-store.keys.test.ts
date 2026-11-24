// server/lib/integrations/catalog/catalog-store.keys.test.ts
// Tests for the additive `keys` filter on getIntegrationCatalogForWorkspace +
// getIntegrationCatalogCount. Mirrors the catalog-store.test.ts real-DB harness
// (self-seeded unique rows to avoid global-catalog-row race; see MEMORY.md
// real-db-tests-global-catalog-row-is-shared-state.md).
import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { db, pool } from "../../../db";
import { workspaces, users, integrationCatalog } from "@shared/schema";
import { getIntegrationCatalogForWorkspace, getIntegrationCatalogCount } from "./catalog-store";

describe("catalog-store keys= filter", () => {
  let workspaceId: string;
  let userId: string;
  let keyLinear: string;
  let keyNotion: string;
  let keyOther: string;

  beforeEach(async () => {
    workspaceId = randomUUID();
    userId = randomUUID();
    const suffix = workspaceId.slice(-8);
    keyLinear = `test-linear-${suffix}`;
    keyNotion = `test-notion-${suffix}`;
    keyOther = `test-other-${suffix}`;

    await db.insert(users).values({
      id: userId, email: `${userId}@t.com`, fullName: "T", status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: workspaceId, name: "T", slug: `t-${suffix}`, plan: "pro",
    } as any);
    await db.insert(integrationCatalog).values([
      { catalogKey: keyLinear, substrate: "native", displayName: "Test Linear", category: "engineering", status: "supported_now" },
      { catalogKey: keyNotion, substrate: "composio", displayName: "Test Notion", category: "productivity", status: "supported_now" },
      { catalogKey: keyOther, substrate: "composio", displayName: "Test Other", category: "other", status: "surface_integration" },
    ] as any);
  });

  afterEach(async () => {
    await pool.query(`DELETE FROM integrations WHERE workspace_id = $1`, [workspaceId]);
    await pool.query(`DELETE FROM workspaces WHERE id = $1`, [workspaceId]);
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await pool.query(`DELETE FROM integration_catalog WHERE catalog_key = ANY($1::text[])`, [
      [keyLinear, keyNotion, keyOther],
    ]);
  });

  it("keys filter restricts list to only the requested catalogKeys", async () => {
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, {
      keys: [keyLinear, keyNotion],
    });
    const returnedKeys = rows.map((r) => r.catalogKey);
    expect(returnedKeys).toContain(keyLinear);
    expect(returnedKeys).toContain(keyNotion);
    expect(returnedKeys).not.toContain(keyOther);
  });

  it("getIntegrationCatalogCount respects the keys filter", async () => {
    const count = await getIntegrationCatalogCount(workspaceId, {
      keys: [keyLinear, keyNotion],
    });
    expect(count).toBe(2);
  });

  it("empty keys array → unfiltered (backward compatible)", async () => {
    const rows = await getIntegrationCatalogForWorkspace(workspaceId, { keys: [] });
    const returnedKeys = rows.map((r) => r.catalogKey);
    // All three seeded keys should be present when keys is empty.
    expect(returnedKeys).toContain(keyLinear);
    expect(returnedKeys).toContain(keyNotion);
    expect(returnedKeys).toContain(keyOther);
  });

  it("keys=undefined → unfiltered (backward compatible)", async () => {
    const rows = await getIntegrationCatalogForWorkspace(workspaceId);
    const returnedKeys = rows.map((r) => r.catalogKey);
    expect(returnedKeys).toContain(keyLinear);
    expect(returnedKeys).toContain(keyOther);
  });
});
