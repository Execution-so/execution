// Postgres advisory locks for scheduled jobs (spec 2026-09-14, "Job locking",
// D3). Two modes because the two memory jobs differ:
//
//   withXactJobLock    the lock lives inside a transaction on a dedicated
//                      client and dies with it (commit, rollback, or a dead
//                      connection). For jobs that make NO HTTP calls; a
//                      transaction may never span a model or embedding call
//                      (IRON RULE, pace-narrative-pool-contention).
//   withSessionJobLock a dedicated client holds a session lock while the
//                      body runs its own discrete pool queries and HTTP
//                      calls. If the unlock fails, the client is destroyed
//                      (release(true)) so a still-locked connection can never
//                      go back into the pool and block tomorrow's run.
//
// `null` means another holder had the lock and the body did not run. The
// thirteen `xJobRunning` booleans in server/index.ts are not migrated here;
// F3 does that. These are the first users.
//
// Session locks are not pooler-safe: through a transaction-mode connection
// pooler (e.g. PgBouncer, Neon's "-pooler" endpoint), two pool.connect()
// clients can share a backend PID between statements, so a second caller can
// see the lock as already held by itself. If this app ever runs behind a
// transaction-mode pooler, withSessionJobLock callers must move to a
// transaction lock on the idle dedicated client instead.

import type { PoolClient } from "pg";
import { pool } from "../../db";

export async function withXactJobLock<T>(name: string, fn: (client: PoolClient) => Promise<T>): Promise<T | null> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const r = await client.query<{ got: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS got", [name]);
    if (!r.rows[0].got) {
      await client.query("ROLLBACK");
      return null;
    }
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {
      broken = true;
    });
    throw err;
  } finally {
    client.release(broken);
  }
}

export async function withSessionJobLock<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  const client = await pool.connect();
  let got = false;
  let broken = false;
  try {
    let r;
    try {
      r = await client.query<{ got: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS got", [name]);
    } catch (err) {
      broken = true;
      throw err;
    }
    got = r.rows[0].got;
    if (!got) return null;
    return await fn();
  } finally {
    if (got) {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [name]);
      } catch (err) {
        broken = true;
        console.error(`[job-lock] unlock failed for ${name}; destroying the connection so the lock cannot leak:`, err);
      }
    }
    client.release(broken);
  }
}
