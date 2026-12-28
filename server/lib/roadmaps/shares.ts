/**
 * Public share link for a saved roadmap. One row per roadmap; only the SHA-256
 * of the token is stored, so a copy of the table opens nothing. Callers pass the
 * found roadmap's id (never req.params.id: "default" is not an id).
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../../db";
import { auditLogs, roadmapShares } from "@shared/schema";
import type { RoadmapShareState } from "@shared/roadmaps";

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

export async function getRoadmapShareState(roadmapId: string, workspaceId: string): Promise<RoadmapShareState> {
  const [row] = await db
    .select({ createdAt: roadmapShares.createdAt, approved:roadmapShares.approved })
    .from(roadmapShares)
    .where(and(eq(roadmapShares.roadmapId, roadmapId), eq(roadmapShares.workspaceId, workspaceId)));
  return { shared: !!row, createdAt: row?.createdAt.toISOString() ?? null, ...(row && !row.approved ? { needsReview: true } : {}) };
}

/** Turning on again rotates the link: the old token stops working. The token is returned once. */
export type ApprovedScope = NonNullable<typeof roadmapShares.$inferSelect.approved>;
export async function turnOnRoadmapShare(roadmapId: string, workspaceId: string, userId: string, approved: ApprovedScope = { pairs: [], includeDrafts: false }): Promise<{ token: string }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashOf(token);
  await db.transaction(async (tx) => {
    await tx
      .insert(roadmapShares)
      .values({ workspaceId, roadmapId, createdByUserId: userId, tokenHash, approved })
      .onConflictDoUpdate({
        target: roadmapShares.roadmapId,
        set: { tokenHash, approved, createdByUserId: userId, createdAt: new Date() },
      });
    await tx.insert(auditLogs).values({ workspaceId, userId, action: "roadmap.shared", entityType: "roadmap", entityId: roadmapId });
  });
  return { token };
}

export async function turnOffRoadmapShare(roadmapId: string, workspaceId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(roadmapShares)
      .where(and(eq(roadmapShares.roadmapId, roadmapId), eq(roadmapShares.workspaceId, workspaceId)))
      .returning({ id: roadmapShares.roadmapId });
    // A second unshare removes nothing, so it is not an event.
    if (removed.length === 0) return;
    await tx.insert(auditLogs).values({ workspaceId, userId, action: "roadmap.unshared", entityType: "roadmap", entityId: roadmapId });
  });
}

export async function findShareByToken(token: string) {
  const [row] = await db
    .select({ roadmapId: roadmapShares.roadmapId, workspaceId: roadmapShares.workspaceId, approved: roadmapShares.approved })
    .from(roadmapShares)
    .where(eq(roadmapShares.tokenHash, hashOf(token)));
  return row ?? null;
}
