/**
 * Real-DB test for createAuditLog's optional actorKind (F5 R9): the window
 * writes `actorKind 'user'` on every memory write.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { randomUUID } from "crypto";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { createAuditLog } from "./storage";
import { pool } from "./db";

let fx: TwoWorkspaceFixture;
const withKind = randomUUID();
const without = randomUUID();

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
});

afterAll(async () => {
  await pool.query(`DELETE FROM audit_logs WHERE entity_id = ANY($1::varchar[])`, [[withKind, without]]);
  await fx.cleanup();
});

const actorKindOf = async (entityId: string) =>
  (await pool.query(`SELECT actor_kind FROM audit_logs WHERE entity_id = $1`, [entityId])).rows.map((r) => r.actor_kind);

describe("createAuditLog actorKind (F5 R9)", () => {
  // protects=criterion 9: a window write can record actorKind 'user', and existing callers that omit it still write null; fails_when=createAuditLog drops or renames the field; no_claim=which routes pass it (Task A.3)
  it("persists actorKind when given and leaves it null when omitted", async () => {
    await createAuditLog({ workspaceId: fx.a.workspaceId, userId: fx.userId, action: "memory.confirm", entityType: "workspace_memory", entityId: withKind, actorKind: "user" });
    await createAuditLog({ workspaceId: fx.a.workspaceId, userId: fx.userId, action: "memory.confirm", entityType: "workspace_memory", entityId: without });
    expect(await actorKindOf(withKind)).toEqual(["user"]);
    expect(await actorKindOf(without)).toEqual([null]);
  });
});
