import { db } from "../../db";
import { users, workspaceMembers } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Returns the subset of `userIds` that cannot be assigned in the given
 * workspace: not members, or removed agents (decision 0015). A removed agent
 * keeps the work it already had, so ids in `alreadyAssigned` are checked for
 * membership only. Empty `userIds` returns empty array (cheap no-op).
 */
export async function findNonWorkspaceMembers(
  workspaceId: string,
  userIds: string[],
  alreadyAssigned: readonly (string | null)[] = [],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({ userId: workspaceMembers.userId, kind: users.kind, status: users.status })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        inArray(workspaceMembers.userId, userIds)
      )
    );
  const assignable = new Set(
    rows.filter((r) => r.kind !== "agent" || r.status === "active" || alreadyAssigned.includes(r.userId)).map((r) => r.userId),
  );
  return userIds.filter((id) => !assignable.has(id));
}

type Reader = Pick<typeof db, "select">;

/**
 * In the write's transaction: drops agents removed since the caller's check and
 * share-locks the rest, so a removal waits for the write to commit (TD-061).
 * People pass through. Pass only ids being newly assigned: unlike
 * findNonWorkspaceMembers, a removed agent that already has the work is dropped too.
 */
export async function keepAssignableInTx(tx: Reader, userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return userIds;
  const agents = await tx
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(and(inArray(users.id, userIds), eq(users.kind, "agent")))
    .for("share");
  const gone = new Set(agents.filter((r) => r.status !== "active").map((r) => r.id));
  return userIds.filter((id) => !gone.has(id));
}

/** A person member of the workspace: the only kind that may own an initiative (decision 0015, D5). */
export async function isPersonMember(workspaceId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId), eq(users.kind, "person")))
    .limit(1);
  return !!row;
}
