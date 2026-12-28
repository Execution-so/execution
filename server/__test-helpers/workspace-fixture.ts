// Real-DB fixture: seeds TWO complete workspaces so every scoping test can
// assert "workspace B cannot reach workspace A's row".
//
// Imports db via a bypass path on purpose - vitest.config.ts aliases the
// literal import strings "./db" and "../db" to a stub, so a real-DB test
// that imports either of those proves nothing. "../../server/db" resolves
// to the same file on disk but doesn't match the alias key.
import { randomUUID } from "crypto";
import { db } from "../../server/db";
import {
  workspaces,
  users,
  teams,
  plans,
  objectives,
  keyResults,
  initiatives,
  initiativeKrLinks,
  workspaceMembers,
} from "@shared/schema";
import { inArray, eq } from "drizzle-orm";

const SYS_USER_ID = "b1c2d3e4-f5a6-7890-bcde-f01234567890";

export interface SeededWorkspace {
  workspaceId: string;
  teamId: string;
  planId: string;
  objectiveId: string;
  krId: string;
  initiativeId: string;
}

export interface TwoWorkspaceFixture {
  a: SeededWorkspace;
  b: SeededWorkspace;
  userId: string;
  outsiderUserId: string;
  cleanup: () => Promise<void>;
}

async function seedOne(): Promise<SeededWorkspace> {
  const workspaceId = randomUUID();
  const teamId = randomUUID();
  const planId = randomUUID();
  const objectiveId = randomUUID();
  const krId = randomUUID();
  const initiativeId = randomUUID();

  await db.insert(workspaces).values({
    id: workspaceId,
    name: `ws-${workspaceId.slice(0, 8)}`,
    slug: `ws-${workspaceId.slice(0, 8)}`,
    // Pinned, not the schema default (free since migration 0017): suites here exercise paid gates.
    subscriptionTier: "pro_plus",
    plan: "pro_plus",
  });
  await db.insert(teams).values({ id: teamId, workspaceId, name: "Company" });
  await db.insert(plans).values({
    id: planId,
    workspaceId,
    teamId,
    name: "Plan",
    ownerId: SYS_USER_ID,
    timePeriodStart: "2026-01-01",
    timePeriodEnd: "2026-12-31",
  });
  await db.insert(objectives).values({ id: objectiveId, planId, title: "Objective" });
  await db.insert(keyResults).values({
    id: krId,
    objectiveId,
    title: "KR",
    ownerId: SYS_USER_ID,
  });
  await db.insert(initiatives).values({
    id: initiativeId,
    workspaceId,
    teamId,
    title: "Initiative",
    ownerId: SYS_USER_ID,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  await db.insert(initiativeKrLinks).values({ initiativeId, keyResultId: krId });
  await db.insert(workspaceMembers).values({
    workspaceId,
    userId: SYS_USER_ID,
    role: "editor",
  });

  return { workspaceId, teamId, planId, objectiveId, krId, initiativeId };
}

export async function seedTwoWorkspaces(): Promise<TwoWorkspaceFixture> {
  // Shared sys user, idempotent so parallel files do not fight over it.
  await db
    .insert(users)
    .values({
      id: SYS_USER_ID,
      email: `sys-${SYS_USER_ID}@test.local`,
      fullName: "Sys",
      passwordHash: "x",
    })
    .onConflictDoNothing();

  const a = await seedOne();
  const b = await seedOne();

  // Member of neither workspace - exercises the requireWorkspace 403 branch.
  const outsiderUserId = randomUUID();
  await db.insert(users).values({
    id: outsiderUserId,
    email: `outsider-${outsiderUserId}@test.local`,
    fullName: "Outsider",
    passwordHash: "x",
  });

  return {
    a,
    b,
    userId: SYS_USER_ID,
    outsiderUserId,
    cleanup: async () => {
      // Workspace delete cascades to teams/plans/objectives/KRs/workspaceMembers.
      await db.delete(workspaces).where(inArray(workspaces.id, [a.workspaceId, b.workspaceId]));
      await db.delete(users).where(eq(users.id, outsiderUserId));
    },
  };
}
