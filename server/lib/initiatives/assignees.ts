import { db } from "../../db";
import { initiativeAssignees, users, initiatives } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import { keepAssignableInTx } from "../workspace/validate-members";

export function diffAssignees(
  current: string[],
  target: string[]
): { toAdd: string[]; toRemove: string[] } {
  const currentSet = new Set(current);
  const targetSet = new Set(target);
  const toAdd = Array.from(targetSet).filter((id) => !currentSet.has(id));
  const toRemove = Array.from(currentSet).filter((id) => !targetSet.has(id));
  return { toAdd, toRemove };
}

export interface AssigneeSummary {
  userId: string;
  fullName: string;
  avatarUrl: string | null;
}

export async function getInitiativeAssignees(
  initiativeId: string
): Promise<AssigneeSummary[]> {
  const rows = await db
    .select({
      userId: users.id,
      fullName: users.fullName,
      avatarUrl: users.avatarUrl,
    })
    .from(initiativeAssignees)
    .innerJoin(users, eq(initiativeAssignees.userId, users.id))
    .where(eq(initiativeAssignees.initiativeId, initiativeId));
  return rows;
}

export async function addInitiativeAssignees(
  initiativeId: string,
  userIds: string[],
  assignedBy: string | null
): Promise<string[]> {
  if (userIds.length === 0) return [];
  // The ids actually added (not already assigned, not an agent removed meanwhile): audit and notify these only.
  return db.transaction(async (tx) => {
    const ids = await keepAssignableInTx(tx, userIds);
    if (ids.length === 0) return [];
    const rows = await tx
      .insert(initiativeAssignees)
      .values(ids.map((userId) => ({ initiativeId, userId, assignedBy })))
      .onConflictDoNothing()
      .returning({ userId: initiativeAssignees.userId });
    return rows.map((r) => r.userId);
  });
}

export async function removeInitiativeAssignees(
  initiativeId: string,
  userIds: string[]
): Promise<void> {
  if (userIds.length === 0) return;
  await db
    .delete(initiativeAssignees)
    .where(
      and(
        eq(initiativeAssignees.initiativeId, initiativeId),
        inArray(initiativeAssignees.userId, userIds)
      )
    );
}

export async function setInitiativeAssignees(
  initiativeId: string,
  targetUserIds: string[],
  assignedBy: string | null
): Promise<{ added: string[]; removed: string[] }> {
  const current = await getInitiativeAssignees(initiativeId);
  const currentIds = current.map((a) => a.userId);
  const diff = diffAssignees(currentIds, targetUserIds);
  const { toRemove } = diff;
  let toAdd = diff.toAdd;
  if (toAdd.length === 0 && toRemove.length === 0) {
    return { added: [], removed: [] };
  }
  await db.transaction(async (tx) => {
    toAdd = await keepAssignableInTx(tx, toAdd);
    if (toAdd.length > 0) {
      const rows = toAdd.map((userId) => ({
        initiativeId,
        userId,
        assignedBy,
      }));
      await tx.insert(initiativeAssignees).values(rows).onConflictDoNothing();
    }
    if (toRemove.length > 0) {
      await tx
        .delete(initiativeAssignees)
        .where(
          and(
            eq(initiativeAssignees.initiativeId, initiativeId),
            inArray(initiativeAssignees.userId, toRemove)
          )
        );
    }
  });
  return { added: toAdd, removed: toRemove };
}

export async function getUserAssignedInitiativeIds(
  userId: string,
  workspaceId: string
): Promise<string[]> {
  const rows = await db
    .select({ id: initiatives.id })
    .from(initiativeAssignees)
    .innerJoin(
      initiatives,
      eq(initiativeAssignees.initiativeId, initiatives.id)
    )
    .where(
      and(
        eq(initiativeAssignees.userId, userId),
        eq(initiatives.workspaceId, workspaceId)
      )
    );
  return rows.map((r) => r.id);
}
