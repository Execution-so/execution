import { db } from "../../db";
import { workspaceMembers } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Returns the subset of `userIds` that are NOT members of the given workspace.
 * Empty `userIds` returns empty array (cheap no-op).
 */
export async function findNonWorkspaceMembers(
  workspaceId: string,
  userIds: string[]
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        inArray(workspaceMembers.userId, userIds)
      )
    );
  const memberSet = new Set(rows.map((r) => r.userId));
  return userIds.filter((id) => !memberSet.has(id));
}
