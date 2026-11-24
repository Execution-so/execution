/**
 * canEditKeyResult against real Postgres: the plan's team decides, and a Key
 * Result of another workspace reads as missing, for its owner too.
 */
import "dotenv/config";
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../../server/db";
import { users, userTeamRoles, workspaceMembers } from "@shared/schema";
import { canEditKeyResult } from "./can-edit";
// The free fixture, not the drift one: drift-finding-narrative is paid, and the public copy runs this file.
import { seedTwoWorkspaces } from "../../__test-helpers/workspace-fixture";

const cleanups: Array<() => Promise<void>> = [];
const userIds: string[] = [];

async function member(workspaceId: string, role: "owner" | "editor" | "viewer", teamId?: string) {
  const id = randomUUID();
  userIds.push(id);
  await db.insert(users).values({ id, email: `kr-edit-${id}@test.local`, fullName: "KR Edit" } as any);
  await db.insert(workspaceMembers).values({ workspaceId, userId: id, role });
  if (teamId) await db.insert(userTeamRoles).values({ userId: id, teamId, role: "editor" } as any);
  return id;
}

afterAll(async () => {
  for (const c of cleanups) await c();
  if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
});

describe("canEditKeyResult", { timeout: 30000 }, () => {
  it("follows the plan's team, refuses a viewer, and reads another workspace's Key Result as missing", async () => {
    const { a, b, cleanup } = await seedTwoWorkspaces();
    cleanups.push(cleanup);

    // An owner edits any Key Result of their own workspace, and none of another's.
    const ownerA = await member(a.workspaceId, "owner");
    const ownerB = await member(b.workspaceId, "owner");
    expect(await canEditKeyResult(ownerA, a.workspaceId, a.krId)).toBe(true);
    expect(await canEditKeyResult(ownerB, b.workspaceId, a.krId)).toBe(false);

    const onTeam = await member(a.workspaceId, "editor", a.teamId);
    const offTeam = await member(a.workspaceId, "editor");
    const viewer = await member(a.workspaceId, "viewer", a.teamId);
    expect(await canEditKeyResult(onTeam, a.workspaceId, a.krId)).toBe(true);
    expect(await canEditKeyResult(offTeam, a.workspaceId, a.krId)).toBe(false);
    expect(await canEditKeyResult(viewer, a.workspaceId, a.krId)).toBe(false);

    // Not a member at all.
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, onTeam));
    expect(await canEditKeyResult(onTeam, a.workspaceId, a.krId)).toBe(false);
  });
});
