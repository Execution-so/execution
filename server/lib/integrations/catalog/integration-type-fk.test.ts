// server/lib/integrations/catalog/integration-type-fk.test.ts
import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { db, pool } from "../../../db";
import { workspaces, users, integrations, integrationCatalog } from "@shared/schema";

describe("integrations.integration_type varchar FK", () => {
  let workspaceId: string;
  let userId: string;
  let trackedWorkspaceIds: string[] = [];
  let trackedUserIds: string[] = [];
  let trackedCatalogKeys: string[] = [];

  beforeEach(async () => {
    workspaceId = randomUUID();
    userId = randomUUID();
    trackedWorkspaceIds = [workspaceId];
    trackedUserIds = [userId];
    trackedCatalogKeys = [];
    await db.insert(users).values({
      id: userId, email: `${userId}@t.com`, fullName: "T", status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: workspaceId, name: "T", slug: `t-${workspaceId.slice(-8)}`, plan: "pro",
    } as any);
  });

  afterEach(async () => {
    await pool.query(`DELETE FROM integrations WHERE workspace_id = ANY($1::text[])`, [trackedWorkspaceIds]);
    await pool.query(`DELETE FROM workspaces WHERE id = ANY($1::text[])`, [trackedWorkspaceIds]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::text[])`, [trackedUserIds]);
    if (trackedCatalogKeys.length) {
      await pool.query(`DELETE FROM integration_catalog WHERE catalog_key = ANY($1::text[])`, [trackedCatalogKeys]);
    }
  });

  it("accepts an existing native catalog key (jira)", async () => {
    await db.insert(integrations).values({
      workspaceId, integrationType: "jira", credentials: {}, status: "active",
    } as any);
    const rows = await pool.query(
      `SELECT integration_type, substrate FROM integrations WHERE workspace_id = $1`,
      [workspaceId],
    );
    expect(rows.rows[0].integration_type).toBe("jira");
    expect(rows.rows[0].substrate).toBe("native"); // default backfill
  });

  it("accepts a non-enum key once a catalog row exists (hubspot)", async () => {
    const key = `hubspot-test-${workspaceId.slice(-6)}`;
    trackedCatalogKeys.push(key);
    await db.insert(integrationCatalog).values({
      catalogKey: key, substrate: "composio", displayName: "HubSpot Test",
      category: "crm", status: "request_access",
    } as any);
    await db.insert(integrations).values({
      workspaceId, integrationType: key, substrate: "composio", credentials: {}, status: "active",
    } as any);
    const rows = await pool.query(
      `SELECT integration_type FROM integrations WHERE workspace_id = $1`,
      [workspaceId],
    );
    expect(rows.rows[0].integration_type).toBe(key);
  });

  it("rejects an integration_type with no catalog row (FK violation)", async () => {
    await expect(
      db.insert(integrations).values({
        workspaceId, integrationType: `ghost-${workspaceId.slice(-6)}`,
        credentials: {}, status: "active",
      } as any),
    ).rejects.toThrow();
  });
});
