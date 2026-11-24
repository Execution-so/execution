// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect } from "vitest";
import { pool } from "../../../db";
import { seedNativeIntegrationCatalog } from "./seed-native";

// NOTE (eng-review): no destructive afterAll. Native catalog rows are GLOBAL —
// boot seeds them and the FK `integrations_type_catalog_fk` (Phase 3A) now
// references them from live `integrations` rows. Deleting them mid-run violates
// the FK and destroys real dev workspace data. The seeder is idempotent
// (onConflictDoNothing), so re-running leaves exactly the expected set.
// Assert presence + idempotency by querying only the known native keys.
describe("seedNativeIntegrationCatalog", () => {
  const NATIVE_KEYS = ["jira", "linear", "clickup", "slack", "github"];

  it("seeds every native row as native/supported_now", async () => {
    await seedNativeIntegrationCatalog();
    const res = await pool.query(
      `SELECT catalog_key, substrate, status FROM integration_catalog WHERE catalog_key = ANY($1::text[])`,
      [NATIVE_KEYS],
    );
    expect(res.rows.length).toBe(NATIVE_KEYS.length);
    for (const row of res.rows) {
      expect(row.substrate).toBe("native");
      expect(row.status).toBe("supported_now");
    }
  });

  it("is idempotent (second run does not duplicate)", async () => {
    await seedNativeIntegrationCatalog();
    await seedNativeIntegrationCatalog();
    const res = await pool.query(
      `SELECT count(*)::int AS n FROM integration_catalog WHERE catalog_key = ANY($1::text[])`,
      [NATIVE_KEYS],
    );
    expect(res.rows[0].n).toBe(NATIVE_KEYS.length);
  });
});
