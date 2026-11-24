// Vitest globalSetup for the server suites (vitest.config.ts). Runs once per
// `npm test`, in the main process, before and after every test file.
//
// WHY: the real-DB suites create workspaces and users against whatever
// DATABASE_URL points at and never delete them. In CI that is a throwaway
// Postgres service (ci.yml). On a laptop it is the Neon dev DB, and the
// leftovers accumulate: 14,806 workspaces pruned on 2026-09-06, another 1,058
// plus 18,275 users on 2026-09-07, with the DB at 187 MB against a 512 MB cap.
//
// WHAT: setup() reads the DB's own clock (created_at is a naive timestamp
// written by now(); a laptop Date would be off by the local offset). teardown()
// deletes every workspace created since then that has no member with a
// real-looking email, then every user created since then with a test-shaped
// email and no workspace. Rows older than the run are never touched, nor is
// anything a real person is a member of.
//
// GUARDS: only against neon.tech (the dev DB), never in CI, and only when a
// DATABASE_URL is set at all. Set VITEST_KEEP_DB_ROWS=1 to skip the teardown
// for a run (to inspect what a suite left behind).
import "dotenv/config";

const url = process.env.DATABASE_URL ?? "";
const enabled = /neon\.tech/.test(url) && !process.env.CI && !process.env.VITEST_KEEP_DB_ROWS;

const TESTMAIL =
  "(u.email LIKE '%@example.com' OR u.email LIKE '%.test' OR u.email LIKE '%@t.com' OR u.email LIKE '%@test.com' OR u.email LIKE '%@test.dev' OR u.email LIKE '%.local' OR u.email LIKE '%@example.org' OR u.email LIKE '%@example.net')";

let runStartedAt: string | null = null;

async function withPool<T>(fn: (q: (sql: string, params?: unknown[]) => Promise<any>) => Promise<T>): Promise<T> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 1, statement_timeout: 120000 });
  try {
    return await fn((sql, params) => pool.query(sql, params));
  } finally {
    await pool.end();
  }
}

export async function setup() {
  if (!enabled) return;
  try {
    runStartedAt = await withPool(async (q) => (await q("SELECT now()::text AS t")).rows[0].t);
  } catch (err) {
    console.warn("[vitest.global-setup] could not read the DB clock, teardown will skip:", (err as Error).message);
  }
}

export async function teardown() {
  if (!enabled || !runStartedAt) return;
  try {
    const { ws, users } = await withPool(async (q) => {
      const ws = await q(
        `DELETE FROM workspaces WHERE id IN (
           SELECT w.id FROM workspaces w
           WHERE w.created_at >= $1::timestamp
             AND NOT EXISTS (
               SELECT 1 FROM workspace_members wm JOIN users u ON u.id = wm.user_id
               WHERE wm.workspace_id = w.id AND NOT ${TESTMAIL}))`,
        [runStartedAt],
      );
      const users = await q(
        `DELETE FROM users WHERE id IN (
           SELECT u.id FROM users u
           WHERE u.created_at >= $1::timestamp AND ${TESTMAIL}
             AND NOT EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.user_id = u.id))`,
        [runStartedAt],
      );
      return { ws: ws.rowCount ?? 0, users: users.rowCount ?? 0 };
    });
    console.log(`[vitest.global-setup] dev DB teardown: ${ws} workspaces, ${users} users removed`);
  } catch (err) {
    // A referenced user (NO ACTION FK) or a network blip must never fail the run.
    console.warn("[vitest.global-setup] dev DB teardown skipped:", (err as Error).message);
  }
}
