// server/lib/integrations/catalog/catalog-health.test.ts
// Real DB. Every row here has a key and a display name of its own, so no suite
// that reads the seeded catalog sees them, and they are deleted after each test.
import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { db, pool } from "../../../db";
import { integrationCatalog } from "@shared/schema";
import { flagCatalogHealth, flagSlugCollisions, listCatalogHealth } from "./catalog-health";

let tag: string;
const key = (suffix: string) => `hx-${tag}-${suffix}`;

async function addRow(suffix: string, displayName: string) {
  await db.insert(integrationCatalog).values({ catalogKey: key(suffix), substrate: "composio", displayName, category: "crm", status: "surface_integration" } as any);
}
async function health(suffix: string) {
  const r = await pool.query(`SELECT health_issue, health_reason, health_since FROM integration_catalog WHERE catalog_key = $1`, [key(suffix)]);
  return r.rows[0];
}

beforeEach(() => { tag = randomUUID().slice(-8); });
afterEach(async () => { await pool.query(`DELETE FROM integration_catalog WHERE catalog_key LIKE $1`, [`hx-${tag}-%`]); });

describe("flagCatalogHealth", () => {
  it("sets the issue, the reason and since; the same issue again keeps the first date, a new issue restarts it", async () => {
    await addRow("a", `Hx ${tag}`);
    await flagCatalogHealth(key("a"), "recipe_degraded", "first");
    expect(await health("a")).toMatchObject({ health_issue: "recipe_degraded", health_reason: "first" });

    await pool.query(`UPDATE integration_catalog SET health_since = now() - interval '3 days' WHERE catalog_key = $1`, [key("a")]);
    await flagCatalogHealth(key("a"), "recipe_degraded", "second");
    const again = await health("a");
    expect(again.health_reason).toBe("second");
    expect(new Date(again.health_since).getTime()).toBeLessThan(Date.now() - 2 * 24 * 3600 * 1000);

    await flagCatalogHealth(key("a"), "slug_unresolved", "third");
    const changed = await health("a");
    expect(changed.health_issue).toBe("slug_unresolved");
    expect(new Date(changed.health_since).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("flagSlugCollisions", () => {
  it("flags both keys under one display name when a curated key is among them, and only then", async () => {
    await addRow("a", `Hx ${tag}`);
    await addRow("b", `hx ${tag}`); // the import's spelling differs in case only
    await addRow("c", `Hy ${tag}`);
    await addRow("d", `Hy ${tag}`); // a pair no curated key belongs to

    const flagged = await flagSlugCollisions([key("a")]);

    expect(flagged).toEqual([key("a"), key("b")]);
    expect(await health("a")).toMatchObject({ health_issue: "slug_collision", health_reason: expect.stringContaining(key("b")) });
    expect(await health("b")).toMatchObject({ health_issue: "slug_collision", health_reason: expect.stringContaining(key("a")) });
    expect((await health("a")).health_since).toBeTruthy();
    expect((await health("c")).health_issue).toBeNull();
    expect((await health("d")).health_issue).toBeNull();
  });

  it("lifts the flag once the name is no longer shared, and leaves other issues alone", async () => {
    await addRow("a", `Hx ${tag}`);
    await addRow("b", `Hx ${tag}`);
    await addRow("c", `Hz ${tag}`);
    await flagSlugCollisions([key("a")]);
    await flagCatalogHealth(key("c"), "recipe_degraded", "not the guard's to lift");

    await pool.query(`DELETE FROM integration_catalog WHERE catalog_key = $1`, [key("b")]);
    expect(await flagSlugCollisions([key("a")])).toEqual([]);

    expect(await health("a")).toEqual({ health_issue: null, health_reason: null, health_since: null });
    expect((await health("c")).health_issue).toBe("recipe_degraded");
  });
});

describe("listCatalogHealth", () => {
  it("lists flagged rows only, with what the operator needs", async () => {
    await addRow("a", `Hx ${tag}`);
    await addRow("b", `Hy ${tag}`);
    await flagCatalogHealth(key("a"), "recipe_degraded", "why");

    const mine = (await listCatalogHealth()).filter((r) => r.catalogKey.startsWith(`hx-${tag}-`));

    expect(mine).toEqual([
      { catalogKey: key("a"), displayName: `Hx ${tag}`, healthIssue: "recipe_degraded", healthReason: "why", healthSince: expect.any(Date) },
    ]);
  });

  it("never answers more than 100 rows", async () => {
    await db.insert(integrationCatalog).values(
      Array.from({ length: 101 }, (_, n) => ({
        catalogKey: key(`cap-${n}`), substrate: "composio", displayName: `Hx cap ${tag} ${n}`, category: "crm", status: "surface_integration",
        healthIssue: "recipe_degraded", healthReason: "cap", healthSince: new Date(),
      })) as any,
    );

    expect(await listCatalogHealth()).toHaveLength(100);
  });
});
