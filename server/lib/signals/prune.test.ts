// Real-DB test for the workspace_signals retention prune. Mirrors the harness
// idiom in server/lib/dashboard/metric-snapshot.test.ts: import db via a
// bypass path ("../../../server/db") so this suite talks to the live
// Postgres connection instead of the vitest db-stub alias ("../db"/"./db").
import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../../server/db";
import { workspaces, users, workspaceSignals } from "../../../shared/schema";
import { pruneWorkspaceSignals } from "./prune";

// The rows use "linear" as their source: the column is a foreign key to the
// tool catalog, and Linear is in it in every edition (the free one seeds no
// Composio apps).
const ws = "ws-test-signals-prune";
const ownerId = "u-test-signals-prune-owner";

async function cleanup() {
  await db.delete(workspaceSignals).where(eq(workspaceSignals.workspaceId, ws));
  await db.delete(workspaces).where(eq(workspaces.id, ws));
  await db.delete(users).where(eq(users.id, ownerId));
}

beforeEach(async () => {
  await cleanup();
  await db.insert(users).values({
    id: ownerId, email: "signals-prune@test.dev", fullName: "Signals Prune Test",
  }).onConflictDoNothing();
  await db.insert(workspaces).values({
    id: ws, name: "WS", slug: "ws-signals-prune", ownerId,
  }).onConflictDoNothing();
});

afterAll(cleanup);

describe("pruneWorkspaceSignals", () => {
  it("deletes rows older than the retention floor and leaves fresh rows alone", async () => {
    const oldDate = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    const freshDate = new Date();
    await db.insert(workspaceSignals).values([
      { workspaceId: ws, source: "linear", signalKey: "old_key", dimensionsHash: "h1", observedAt: oldDate, value: 1 },
      { workspaceId: ws, source: "linear", signalKey: "fresh_key", dimensionsHash: "h2", observedAt: freshDate, value: 2 },
    ]);

    const { deletedCount } = await pruneWorkspaceSignals();
    expect(deletedCount).toBe(1);

    const remaining = await db
      .select({ key: workspaceSignals.signalKey })
      .from(workspaceSignals)
      .where(eq(workspaceSignals.workspaceId, ws));
    expect(remaining.map((r) => r.key)).toEqual(["fresh_key"]);
  });

  it("is a no-op when nothing is past the retention floor", async () => {
    await db.insert(workspaceSignals).values([
      { workspaceId: ws, source: "linear", signalKey: "fresh_key", dimensionsHash: "h1", observedAt: new Date(), value: 1 },
    ]);
    const { deletedCount } = await pruneWorkspaceSignals();
    expect(deletedCount).toBe(0);
  });

  it("respects a custom olderThanDays argument", async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await db.insert(workspaceSignals).values([
      { workspaceId: ws, source: "linear", signalKey: "ten_days_key", dimensionsHash: "h1", observedAt: tenDaysAgo, value: 1 },
    ]);
    const { deletedCount } = await pruneWorkspaceSignals(5);
    expect(deletedCount).toBe(1);
  });
});
