/**
 * Saved roadmaps. Every function takes workspaceId and filters by it, so a
 * roadmap in another workspace reads as missing (pitfall 23). Rows are parsed
 * through parseRoadmapConfig on every read; `removed` lists the config ids that
 * no longer match a row, so the page can say so.
 */
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db";
import { auditLogs, initiatives, plans, roadmapShares, roadmaps, teams, users, type Roadmap } from "@shared/schema";
import {
  BUILT_IN_ROADMAP_NAME,
  ROADMAP_NAME_MAX,
  parseRoadmapConfig,
  type RemovedFilterIds,
  type RoadmapConfig,
  type RoadmapList,
  type SavedRoadmap,
} from "@shared/roadmaps";

type Creator = { id: string; fullName: string } | null;
const NO_REMOVED: RemovedFilterIds = { teamIds: [], ownerIds: [], planIds: [] };

function toSaved(row: Roadmap, createdBy: Creator, removed: RemovedFilterIds = NO_REMOVED, shared = false): SavedRoadmap {
  return {
    id: row.id,
    revision: row.revision,
    name: row.name,
    viewType: row.viewType,
    config: parseRoadmapConfig(row.config),
    isBuiltIn: row.isBuiltIn,
    createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    removed,
    shared,
  };
}

async function creatorOf(row: Roadmap): Promise<Creator> {
  if (!row.createdByUserId) return null;
  const [u] = await db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.id, row.createdByUserId));
  return u ?? null;
}

/** Ids in the config that match no row. Owners are checked against users, not membership, so someone who left is not removed. */
async function removedIds(config: RoadmapConfig, workspaceId: string): Promise<RemovedFilterIds> {
  const { teamIds = [], ownerIds = [], planIds = [] } = config.filters;
  const gone = async (wanted: string[], table: typeof teams | typeof plans | typeof users, scoped: boolean) => {
    if (!wanted.length) return [];
    const where = scoped
      ? and(eq((table as typeof teams).workspaceId, workspaceId), inArray(table.id, wanted))
      : inArray(table.id, wanted);
    const found = new Set((await db.select({ id: table.id }).from(table as typeof teams).where(where)).map((r) => r.id));
    return wanted.filter((id) => !found.has(id));
  };
  return {
    teamIds: await gone(teamIds, teams, true),
    ownerIds: await gone(ownerIds, users, false),
    planIds: await gone(planIds, plans, true),
  };
}

async function hydrate(row: Roadmap, workspaceId: string): Promise<SavedRoadmap> {
  const config = parseRoadmapConfig(row.config);
  const [share] = await db.select({ id: roadmapShares.id }).from(roadmapShares).where(eq(roadmapShares.roadmapId, row.id));
  return toSaved(row, await creatorOf(row), await removedIds(config, workspaceId), !!share);
}

/** Safe to call twice at once: the partial unique index makes the second insert a no-op. */
export async function ensureBuiltInRoadmap(workspaceId: string): Promise<void> {
  await db
    .insert(roadmaps)
    .values({ workspaceId, name: BUILT_IN_ROADMAP_NAME, isBuiltIn: true, config: parseRoadmapConfig({}) })
    .onConflictDoNothing();
}

export async function listRoadmapsInWorkspace(workspaceId: string, limit: number, offset: number): Promise<RoadmapList> {
  const rows = await db
    .select({ row: roadmaps, creatorId: users.id, creatorName: users.fullName })
    .from(roadmaps)
    .leftJoin(users, eq(users.id, roadmaps.createdByUserId))
    .where(eq(roadmaps.workspaceId, workspaceId))
    .orderBy(desc(roadmaps.isBuiltIn), desc(roadmaps.updatedAt))
    .limit(limit)
    .offset(offset);
  const [{ total }] = await db.select({ total: count() }).from(roadmaps).where(eq(roadmaps.workspaceId, workspaceId));
  const [{ n }] = await db.select({ n: count() }).from(initiatives).where(eq(initiatives.workspaceId, workspaceId));
  const sharedIds = new Set(
    rows.length
      ? (await db.select({ id: roadmapShares.roadmapId }).from(roadmapShares).where(inArray(roadmapShares.roadmapId, rows.map((r) => r.row.id)))).map((s) => s.id)
      : [],
  );
  return {
    roadmaps: rows.map((r) => toSaved(r.row, r.creatorId ? { id: r.creatorId, fullName: r.creatorName ?? "" } : null, NO_REMOVED, sharedIds.has(r.row.id))),
    total,
    initiativeCount: n,
  };
}

export async function getRoadmapInWorkspace(idOrDefault: string, workspaceId: string): Promise<SavedRoadmap | null> {
  const match = idOrDefault === "default" ? eq(roadmaps.isBuiltIn, true) : eq(roadmaps.id, idOrDefault);
  const [row] = await db.select().from(roadmaps).where(and(match, eq(roadmaps.workspaceId, workspaceId)));
  return row ? hydrate(row, workspaceId) : null;
}

export async function createRoadmapInWorkspace(
  workspaceId: string,
  userId: string,
  input: { name: string; viewType: SavedRoadmap["viewType"]; config: RoadmapConfig },
): Promise<SavedRoadmap> {
  const [row] = await db
    .insert(roadmaps)
    .values({ workspaceId, createdByUserId: userId, name: input.name, viewType: input.viewType, config: input.config })
    .returning();
  return hydrate(row, workspaceId);
}

export async function updateRoadmapInWorkspace(
  id: string,
  workspaceId: string,
  patch: { name?: string; config?: RoadmapConfig; revision?: number },
  userId: string,
): Promise<SavedRoadmap | null> {
  // Shared changes are explicit saves now. Keep each revision and its history atomic.
  const row = await db.transaction(async (tx) => {
    const scope = and(eq(roadmaps.id, id), eq(roadmaps.workspaceId, workspaceId));
    const [prior] = await tx.select().from(roadmaps).where(scope).for("update");
    if (!prior || (patch.config && patch.revision !== prior.revision)) return null;
    const [updated] = await tx
      .update(roadmaps)
      .set({
        name: patch.name,
        config: patch.config,
        updatedAt: new Date(),
        revision: prior.revision + (patch.config ? 1 : 0),
      })
      .where(scope)
      .returning();
    const before = parseRoadmapConfig(prior.config);
    const changes = (Object.keys(before) as (keyof RoadmapConfig)[]).flatMap((field) => {
      if (!patch.config || JSON.stringify(before[field]) === JSON.stringify(patch.config[field])) return [];
      return [
        {
          field,
          from: field === "filters" ? undefined : before[field],
          to: field === "filters" ? undefined : patch.config[field],
        },
      ];
    });
    await tx
      .insert(auditLogs)
      .values({
        workspaceId,
        userId,
        entityId: id,
        entityType: "roadmap",
        action: "roadmap.updated",
        metadata: {
          changes,
          revision: updated.revision,
          ...(patch.name && { fromName: prior.name, toName: updated.name }),
        },
      });
    return updated;
  });
  return row ? hydrate(row, workspaceId) : null;
}

export async function duplicateRoadmapInWorkspace(id: string, workspaceId: string, userId: string): Promise<SavedRoadmap | null> {
  const [src] = await db.select().from(roadmaps).where(and(eq(roadmaps.id, id), eq(roadmaps.workspaceId, workspaceId)));
  if (!src) return null;
  const [row] = await db
    .insert(roadmaps)
    .values({
      workspaceId,
      createdByUserId: userId,
      name: `Copy of ${src.name}`.slice(0, ROADMAP_NAME_MAX),
      viewType: src.viewType,
      config: parseRoadmapConfig(src.config),
    })
    .returning();
  return hydrate(row, workspaceId);
}

export async function deleteRoadmapInWorkspace(id: string, workspaceId: string): Promise<"deleted" | "not_found" | "built_in"> {
  const [row] = await db.select({ isBuiltIn: roadmaps.isBuiltIn }).from(roadmaps).where(and(eq(roadmaps.id, id), eq(roadmaps.workspaceId, workspaceId)));
  if (!row) return "not_found";
  if (row.isBuiltIn) return "built_in";
  await db.delete(roadmaps).where(and(eq(roadmaps.id, id), eq(roadmaps.workspaceId, workspaceId), sql`not is_built_in`));
  return "deleted";
}
