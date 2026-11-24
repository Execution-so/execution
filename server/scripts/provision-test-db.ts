// CI-only: bring the test Postgres up to app-runtime shape before the server
// suite runs. Executes the SAME boot-SQL + seeds as app boot
// (server/boot-provision.ts) against DATABASE_URL — so the real-DB integration
// tests (vitest bypass-import) see the pgvector `embedding` column, additive
// columns, seeded `integration_catalog` rows, FKs, the pace-system user, etc.,
// exactly as production does. This is what makes `build-and-test` a real gate
// instead of skipping those suites.
//
// Invoked in .github/workflows/ci.yml AFTER `drizzle-kit push` and BEFORE the
// tests. Requires DATABASE_URL to point at the test DB (set in the workflow);
// no dotenv on purpose, so it can never silently target a dev/staging DB.
// Exits non-zero on failure (runBootProvisioning's FATAL steps process.exit(1)).
import { pool } from "../db";
import { runBootProvisioning } from "../boot-provision";

(async () => {
  try {
    await runBootProvisioning(pool);
    console.log("[provision-test-db] provisioning complete");
    await pool.end();
    process.exit(0);
  } catch (err) {
    console.error("[provision-test-db] provisioning failed:", err);
    process.exit(1);
  }
})();
