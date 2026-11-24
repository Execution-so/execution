/**
 * Migration-drift guard: pace_citation_source enum — W22 GitHub read tools
 *
 * Spec §9.5: insert a pulseMessageCitations row with source: "github_pr"
 * and read it back, asserting the value round-trips.
 *
 * Real-DB test — uses the bypass import path (not "../db") so the Vitest
 * alias in vitest.config.ts does NOT redirect it to the db-stub.
 * See vitest.config.ts §"DB STUB ALIAS — READ BEFORE EDITING" for the
 * bypass-path pattern used here.
 *
 * The beforeAll block applies the same ALTER TYPE statements as the
 * server/index.ts boot migration, ensuring the test DB has the new enum
 * values before the insert runs. This mirrors production behaviour: the
 * boot block runs before any request handler could insert a citation.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
// Non-aliased path — bypasses the "../db" stub alias in vitest.config.ts.
import { db, pool } from "../../db";
import {
  pulseMessageCitations,
  pulseMessages,
  pulseConversations,
  workspaces,
  users,
} from "../../../shared/schema";

// Fixed test-scoped IDs — using a unique prefix so they don't collide with
// production data and can be swept in afterAll.
const TEST_PREFIX = "test-pcs-github";
const WS_ID   = `${TEST_PREFIX}-ws-1`;
const USR_ID  = `${TEST_PREFIX}-usr-1`;
const CONV_ID = `${TEST_PREFIX}-conv-1`;
const MSG_ID  = `${TEST_PREFIX}-msg-1`;
const CIT_ID  = `${TEST_PREFIX}-cit-1`;

beforeAll(async () => {
  // 1. Ensure the new enum values exist in the DB (mirrors the boot migration).
  //    ALTER TYPE … ADD VALUE cannot run inside a transaction; each call
  //    auto-commits individually — matching the pattern in server/index.ts.
  await pool.query(
    `ALTER TYPE pace_citation_source ADD VALUE IF NOT EXISTS 'github_pr'`
  );
  await pool.query(
    `ALTER TYPE pace_citation_source ADD VALUE IF NOT EXISTS 'github_commit'`
  );

  // 1b. Clean slate for the fixed-ID citation row so a prior hard-killed run
  //     (which skips afterAll) doesn't fail this run on a duplicate PK. The
  //     FK-chain inserts below are guarded by ON CONFLICT DO NOTHING.
  await pool.query(`DELETE FROM pulse_message_citations WHERE id = $1`, [CIT_ID]);

  // 2. Create the minimal FK chain required to insert a citation row.
  //    workspace → user → conversation → message → citation
  //    ON CONFLICT DO NOTHING makes the setup idempotent across reruns.
  await pool.query(
    `INSERT INTO workspaces (id, name, slug)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [WS_ID, "GitHub Enum Test WS", `${TEST_PREFIX}-slug`]
  );

  await pool.query(
    `INSERT INTO users (id, email, full_name, status, email_verified)
     VALUES ($1, $2, $3, 'active', true)
     ON CONFLICT (id) DO NOTHING`,
    [USR_ID, `${TEST_PREFIX}@test.local`, "GitHub Enum Test User"]
  );

  await pool.query(
    `INSERT INTO pulse_conversations (id, workspace_id, user_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [CONV_ID, WS_ID, USR_ID]
  );

  await pool.query(
    `INSERT INTO pulse_messages (id, conversation_id, role, content)
     VALUES ($1, $2, 'assistant', 'test message')
     ON CONFLICT (id) DO NOTHING`,
    [MSG_ID, CONV_ID]
  );
});

afterAll(async () => {
  // Cascade deletes handle child rows when workspace is deleted, but we
  // explicitly delete in reverse FK order for clarity and safety.
  await db.delete(pulseMessageCitations).where(eq(pulseMessageCitations.id, CIT_ID));
  await pool.query(`DELETE FROM pulse_messages WHERE id = $1`, [MSG_ID]);
  await pool.query(`DELETE FROM pulse_conversations WHERE id = $1`, [CONV_ID]);
  await pool.query(`DELETE FROM users WHERE id = $1`, [USR_ID]);
  await pool.query(`DELETE FROM workspaces WHERE id = $1`, [WS_ID]);
  // NB: do NOT call pool.end() here — `pool` is the module-level singleton
  // from server/db.ts shared by the Drizzle `db` instance. The other real-DB
  // tests (seed-pace-system-user, dashboard-narrative/schema) rely on vitest
  // closing the worker to release the connection; ending it here risks
  // "Cannot use a pool after calling end" on teardown.
});

describe("pace_citation_source enum — github_pr / github_commit (W22 migration drift guard)", () => {
  it('pace_citation_source has "github_pr" value after boot migration', async () => {
    const result = await pool.query<{ enumlabel: string }>(
      `SELECT e.enumlabel
       FROM pg_enum e
       JOIN pg_type t ON e.enumtypid = t.oid
       WHERE t.typname = 'pace_citation_source'
         AND e.enumlabel IN ('github_pr', 'github_commit')
       ORDER BY e.enumlabel`
    );
    const labels = result.rows.map((r) => r.enumlabel);
    expect(labels).toContain("github_pr");
    expect(labels).toContain("github_commit");
  });

  it('inserts a pulseMessageCitations row with source "github_pr" and reads it back (round-trip)', async () => {
    // Insert the citation row with the new enum value.
    await db.insert(pulseMessageCitations).values({
      id: CIT_ID,
      messageId: MSG_ID,
      ref: 1,
      source: "github_pr",
      rowId: "gh-pr-42",
      externalUrl: "https://github.com/org/repo/pull/42",
    });

    // Read it back and assert the value round-tripped correctly.
    const [row] = await db
      .select()
      .from(pulseMessageCitations)
      .where(eq(pulseMessageCitations.id, CIT_ID));

    expect(row).toBeDefined();
    expect(row.source).toBe("github_pr");
    expect(row.rowId).toBe("gh-pr-42");
    expect(row.externalUrl).toBe("https://github.com/org/repo/pull/42");
    expect(row.messageId).toBe(MSG_ID);
  });
});
