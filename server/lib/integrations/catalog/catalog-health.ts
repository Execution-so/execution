// server/lib/integrations/catalog/catalog-health.ts
// The operator health flag on integration_catalog: health_issue, health_reason and
// health_since, all null on a healthy row. Raised where a problem is seen, listed
// in System Admin (Catalog Health). A row holds one issue: the latest writer wins.
import { asc, eq, isNotNull, sql } from "drizzle-orm";
import { db, pool } from "../../../db";
import { integrationCatalog } from "@shared/schema";

export type CatalogHealthIssue = NonNullable<(typeof integrationCatalog.$inferSelect)["healthIssue"]>;

/**
 * Raises a flag on one catalog row. The same issue seen again keeps its first
 * date, so "since" is when it began. Best effort: a flag never breaks the path
 * that raised it.
 */
export async function flagCatalogHealth(catalogKey: string, issue: CatalogHealthIssue, reason: string): Promise<void> {
  try {
    await db
      .update(integrationCatalog)
      .set({
        healthIssue: issue,
        healthReason: reason.slice(0, 500),
        healthSince: sql`CASE WHEN ${integrationCatalog.healthIssue} = ${issue} THEN ${integrationCatalog.healthSince} ELSE now() END`,
      })
      .where(eq(integrationCatalog.catalogKey, catalogKey));
  } catch (err) {
    console.warn(`[catalog-health] could not flag ${catalogKey} as ${issue}:`, err);
  }
}

/**
 * The slug guard. A catalog key is sent to Composio verbatim as the toolkit slug,
 * and a curated key that is not the real slug shows up, once the full catalog is
 * imported, as two keys under one display name (google_drive beside googledrive
 * shipped to prod). Flags every row of a pair that holds one of `curatedKeys`,
 * and lifts the flag from rows whose name is no longer shared. No network call.
 * Returns the flagged keys.
 */
export async function flagSlugCollisions(curatedKeys: string[]): Promise<string[]> {
  const { rows } = await pool.query<{ name: string; keys: string[] }>(
    `SELECT min(display_name) AS name, array_agg(catalog_key::text ORDER BY catalog_key) AS keys
       FROM integration_catalog
      GROUP BY lower(display_name)
     HAVING count(*) > 1 AND bool_or(catalog_key = ANY($1))`,
    [curatedKeys],
  );
  for (const { name, keys } of rows) {
    for (const key of keys) {
      const others = keys.filter((k) => k !== key).join(", ");
      await flagCatalogHealth(key, "slug_collision", `Shares the display name "${name}" with ${others}: one of these keys is not Composio's slug.`);
    }
  }
  await pool.query(
    `UPDATE integration_catalog c
        SET health_issue = NULL, health_reason = NULL, health_since = NULL
      WHERE c.health_issue = 'slug_collision'
        AND NOT EXISTS (
          SELECT 1 FROM integration_catalog o
           WHERE o.catalog_key <> c.catalog_key AND lower(o.display_name) = lower(c.display_name))`,
  );
  return rows.flatMap((r) => r.keys);
}

/** Flagged rows, the longest standing first. Bounded: a healthy catalog has none. */
export async function listCatalogHealth() {
  return db
    .select({
      catalogKey: integrationCatalog.catalogKey,
      displayName: integrationCatalog.displayName,
      healthIssue: integrationCatalog.healthIssue,
      healthReason: integrationCatalog.healthReason,
      healthSince: integrationCatalog.healthSince,
    })
    .from(integrationCatalog)
    .where(isNotNull(integrationCatalog.healthIssue))
    .orderBy(asc(integrationCatalog.healthSince), asc(integrationCatalog.catalogKey))
    .limit(100);
}
