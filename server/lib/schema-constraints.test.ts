// Real-DB test: imports "../../server/db" to bypass the vitest alias (../db -> stub).
// Checks the DB shape the L33/L37 boot-SQL block promises (2026-09-08), so a
// dev or CI database that drifted from shared/schema.ts fails here, not in prod.
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { strategyRooms, users, velocitySnapshots, workspaces } from "@shared/schema";

const WS = "00000000-0000-0000-0000-0000000000bb";
const ROOM_OWNER = "00000000-0000-0000-0000-0000000000bc";

beforeAll(async () => {
  await db
    .insert(workspaces)
    .values({ id: WS, name: "Schema Constraints Test Workspace", slug: "schema-constraints-test-ws", plan: "free" } as any)
    .onConflictDoNothing();
});

afterAll(async () => {
  await db.delete(velocitySnapshots).where(eq(velocitySnapshots.workspaceId, WS));
  await db.delete(strategyRooms).where(eq(strategyRooms.workspaceId, WS));
  await db.delete(users).where(eq(users.id, ROOM_OWNER));
  await db.delete(workspaces).where(eq(workspaces.id, WS));
});

describe("schema constraints (review L33 + L37)", () => {
  it("velocity_snapshots rejects a second workspace-level row for the same week", async () => {
    const row = { workspaceId: WS, planId: null, weekStartDate: "2026-09-07", weekEndDate: "2026-09-13" };
    await db.insert(velocitySnapshots).values(row);
    // drizzle wraps the pg error; the constraint name sits on error.cause
    await expect(db.insert(velocitySnapshots).values(row)).rejects.toMatchObject({
      cause: { constraint: "velocity_snapshot_unique" },
    });
  });

  it("both nullable-column uniques are NULLS NOT DISTINCT constraints", async () => {
    const { rows } = await db.execute(sql`
      SELECT c.conname, i.indnullsnotdistinct AS nnd
        FROM pg_constraint c
        JOIN pg_index i ON i.indexrelid = c.conindid
       WHERE c.conname IN ('velocity_snapshot_unique', 'read_gaps_dedupe_unique')
       ORDER BY c.conname`);
    expect(rows).toEqual([
      { conname: "read_gaps_dedupe_unique", nnd: true },
      { conname: "velocity_snapshot_unique", nnd: true },
    ]);
  });

  it("comment replies cascade and conversation room links set null on delete", async () => {
    const { rows } = await db.execute(sql`
      SELECT conname, confdeltype FROM pg_constraint
       WHERE conname IN (
         'initiative_comments_parent_comment_id_initiative_comments_id_fk',
         'pulse_conversations_strategy_room_id_strategy_rooms_id_fk'
       ) ORDER BY conname`);
    expect(rows).toEqual([
      { conname: "initiative_comments_parent_comment_id_initiative_comments_id_fk", confdeltype: "c" },
      { conname: "pulse_conversations_strategy_room_id_strategy_rooms_id_fk", confdeltype: "n" },
    ]);
  });

  it("the two indexes that duplicated a UNIQUE are gone", async () => {
    const { rows } = await db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE indexname IN ('users_email_idx', 'magic_links_token_idx')`,
    );
    expect(rows).toEqual([]);
  });

  // L35 (2026-09-12, Sohaib's pick = block): a user who created shared content
  // cannot be hard-deleted. Before this the three links cascaded, so one DELETE
  // on users took every room, decision and agent-action audit row with it.
  it("the three shared-content links to users block the delete (NO ACTION)", async () => {
    const { rows } = await db.execute(sql`
      SELECT conname, confdeltype FROM pg_constraint
       WHERE conname IN (
         'agent_actions_initiated_by_user_id_users_id_fk',
         'strategic_decisions_decided_by_user_id_users_id_fk',
         'strategy_rooms_created_by_user_id_users_id_fk'
       ) ORDER BY conname`);
    expect(rows).toEqual([
      { conname: "agent_actions_initiated_by_user_id_users_id_fk", confdeltype: "a" },
      { conname: "strategic_decisions_decided_by_user_id_users_id_fk", confdeltype: "a" },
      { conname: "strategy_rooms_created_by_user_id_users_id_fk", confdeltype: "a" },
    ]);
  });

  it("hard-deleting a user who created a strategy room is refused and the room survives", async () => {
    await db
      .insert(users)
      .values({ id: ROOM_OWNER, email: "l35-room-owner@example.test", fullName: "L35 Room Owner" })
      .onConflictDoNothing();
    const [room] = await db
      .insert(strategyRooms)
      .values({ workspaceId: WS, title: "L35 room", roomType: "retrospective", createdByUserId: ROOM_OWNER })
      .returning({ id: strategyRooms.id });
    await expect(db.delete(users).where(eq(users.id, ROOM_OWNER))).rejects.toMatchObject({
      cause: { code: "23503" },
    });
    const survivors = await db.select({ id: strategyRooms.id }).from(strategyRooms).where(eq(strategyRooms.id, room.id));
    expect(survivors).toHaveLength(1);
  });
});
