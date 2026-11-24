// Real-DB seam suite: findOrCreateTeamByName — idempotent, case-insensitive team lookup/create.
//
// Harness idioms mirror server/lib/signals/value-feed-integration.test.ts:
//   • db / pool imported via "../../db" — bypasses the vitest alias ("./db" → stub)
//     and gives us a live Postgres connection.
//   • We ALSO mock the db-stub module so that server/storage.ts (which imports "./db",
//     aliased to the stub) picks up the real connection too.
//   • Fixture rows are workspace-scoped with randomUUID() ids; afterAll deletes in FK order.

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "crypto";

// ── Route storage.ts's "./db" (alias → stub) to the real DB ──────────────────
// vitest.config.ts aliases the literal "./db" import string to db-stub.ts, so
// every call inside server/storage.ts uses {} unless we override the stub module.
// Mocking the stub module with the real db module makes storage use the live pool.
vi.mock("../dashboard/__mocks__/db-stub", async () => {
  return await import("../../db");
});

// ── Real db + pool (bypass path — not aliased) ────────────────────────────────
import { db, pool } from "../../db";

// ── Schema tables for direct fixture inserts / assertions ────────────────────
import { workspaces, teams } from "../../../shared/schema";
import { eq } from "drizzle-orm";

// ── System under test ─────────────────────────────────────────────────────────
import { findOrCreateTeamByName } from "../../storage";

// ─────────────────────────────────────────────────────────────────────────────
// Fixture IDs — all workspace-scoped; afterAll deletes in FK-safe order.
// ─────────────────────────────────────────────────────────────────────────────
const suffix = randomUUID().slice(-8);
const WS_ID = `foct-ws-${suffix}`;

describe("findOrCreateTeamByName (real DB)", () => {
  beforeAll(async () => {
    await db.insert(workspaces).values({
      id: WS_ID,
      name: `FOCT ${suffix}`,
      slug: `foct-ws-${suffix}`,
      plan: "free",
    } as any);
  }, 30_000);

  afterAll(async () => {
    await db.delete(teams).where(eq(teams.workspaceId, WS_ID));
    await db.delete(workspaces).where(eq(workspaces.id, WS_ID));
    await pool.end();
  });

  it("creates the team on first call and reuses it on the second (idempotent)", async () => {
    const a = await findOrCreateTeamByName(WS_ID, "Product");
    const b = await findOrCreateTeamByName(WS_ID, "Product");
    expect(a.id).toBe(b.id);
    const rows = await db.select().from(teams).where(eq(teams.workspaceId, WS_ID));
    expect(rows.filter((r) => r.name === "Product")).toHaveLength(1);
  });

  it("matches case-insensitively on the trimmed name (no near-duplicate)", async () => {
    const a = await findOrCreateTeamByName(WS_ID, "Growth");
    const b = await findOrCreateTeamByName(WS_ID, "  growth ");
    expect(b.id).toBe(a.id);
  });
});
