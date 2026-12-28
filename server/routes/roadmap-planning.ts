// Mounted after requireAuth and requireWorkspace. All members can manage their own
// personal filters. Only editors change the workspace's planning board.
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  auditLogs,
  initiatives,
  roadmapPersonalViews as personal,
  roadmapPlanning as planning,
  roadmaps,
} from "@shared/schema";
import { type PlanningItem, moveItem, planningAction, personalFilters } from "@shared/roadmap-planning";
import { db } from "../db";
import { requireEditor } from "../middleware/auth";
import { getInitiativeInWorkspace, getKeyResultInWorkspace } from "../storage-scoped";
import { canAssignToTeam, resolveDefaultTeamId, TeamAccessError } from "../lib/teams/team-access";
import { insertLinkedInitiative, recordInitiativeCreated } from "../storage";
import { markDashboardStale, markPlanNarrativeStaleForEntities, markTeamDashboardStale } from "../edition-pace";
import { getActiveUserIdsForTeam } from "../lib/teams/team-resolve";

export const planningRoutes = Router({ mergeParams: true });
const viewFields = { id: personal.id, name: personal.name, filters: personal.filters, roadmapId: personal.roadmapId };

planningRoutes.get("/me/views", async (req, res) => {
  const views = await db
    .select(viewFields)
    .from(personal)
    .innerJoin(roadmaps, eq(roadmaps.id, personal.roadmapId))
    .where(and(eq(roadmaps.workspaceId, req.workspaceId!), eq(personal.userId, req.user!.id)))
    .orderBy(personal.name);
  res.set("Cache-Control", "private, no-store");
  return res.json({ success: true, data: views });
});
planningRoutes.post("/me/views", async (req, res) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(120), roadmapId: z.string().uuid(), filters: personalFilters })
    .strict()
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Check the filter name and values." });
  const [parent] = await db
    .select({ id: roadmaps.id })
    .from(roadmaps)
    .where(and(eq(roadmaps.workspaceId, req.workspaceId!), eq(roadmaps.id, body.data.roadmapId)));
  if (!parent) return res.status(404).json({ success: false, error: "Roadmap not found" });
  const [view] = await db
    .insert(personal)
    .values({ ...body.data, userId: req.user!.id })
    .returning(viewFields);
  return res.status(201).json({ success: true, data: view });
});
planningRoutes.delete("/me/views/:id", async (req, res) => {
  const parents = db.select({ id: roadmaps.id }).from(roadmaps).where(eq(roadmaps.workspaceId, req.workspaceId!));
  const [row] = await db
    .delete(personal)
    .where(
      and(
        eq(personal.id, String(req.params.id)),
        eq(personal.userId, req.user!.id),
        inArray(personal.roadmapId, parents),
      ),
    )
    .returning({ id: personal.id });
  if (!row) return res.status(404).json({ success: false, error: "View not found" });
  return res.json({ success: true, data: row });
});

planningRoutes.get("/workspace/planning", async (req, res) => {
  const [row] = await db
    .select({ items: planning.items, revision: planning.revision })
    .from(planning)
    .where(eq(planning.workspaceId, req.workspaceId!));
  res.json({ success: true, data: row ?? { items: [], revision: 0 } });
});

class PlanningError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
const bodySchema = z.object({ revision: z.number().int().nonnegative(), change: planningAction }).strict();

planningRoutes.post("/workspace/planning", requireEditor, async (req, res) => {
  const body = bodySchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Check the planning fields and dates." });
  const { change, revision } = body.data;
  const ws = req.workspaceId!,
    user = req.user!.id;
  const kr =
    change.action === "schedule"
      ? change.keyResultId
      : "item" in change && change.item.kind === "idea"
        ? change.item.keyResultId
        : null;
  if (kr && !(await getKeyResultInWorkspace(kr, ws)))
    return res.status(404).json({ success: false, error: "Key Result not found" });
  if (change.action === "schedule" && change.startDate > change.endDate)
    return res.status(400).json({ success: false, error: "End date precedes start date." });
  let teamId: string | undefined;
  if (change.action === "schedule") {
    if (change.teamId && !(await canAssignToTeam(user, ws, req.workspaceRole!, change.teamId)))
      return res.status(403).json({ success: false, error: "Choose a team you can assign work to." });
    try {
      teamId = change.teamId ?? (await resolveDefaultTeamId(user, ws, req.workspaceRole!));
    } catch (e) {
      if (e instanceof TeamAccessError)
        return res.status(400).json({ success: false, error: "Choose a team to schedule this initiative." });
      throw e;
    }
  }
  const source = change.action === "rank" ? await getInitiativeInWorkspace(change.initiativeId, ws) : null;
  try {
    const result = await db.transaction(async (tx) => {
      await tx.insert(planning).values({ workspaceId: ws }).onConflictDoNothing();
      const [board] = await tx.select().from(planning).where(eq(planning.workspaceId, ws)).for("update");
      if (board.revision !== revision)
        throw new PlanningError("The plan changed. Review the newest version and try again.", 409);
      let items = board.items as PlanningItem[];
      let scheduled: typeof initiatives.$inferSelect | undefined;
      const id = "id" in change ? change.id : randomUUID();
      const position = (rows: PlanningItem[]) => {
        const entry = rows.find((i) => i.id === id);
        if (!entry) return null;
        if (entry.kind === "milestone") return { title: entry.title, position: entry.date };
        const rank =
          rows.filter((i) => i.kind === "idea" && i.horizon === entry.horizon).findIndex((i) => i.id === id) + 1;
        return { title: entry.title, position: entry.horizon + " #" + rank };
      };
      const before = position(items);
      if (change.action === "add") items.push({ ...change.item, id });
      else if (change.action === "rank") {
        if (!source) throw new PlanningError("Initiative not found", 404);
        if (items.some((i) => i.initiativeId === source.id)) throw new PlanningError("Already ranked.");
        items.push({
          kind: "idea",
          title: source.title,
          id,
          initiativeId: source.id,
          reason: change.reason,
          horizon: change.horizon,
        });
      } else {
        const item = items.find((i) => i.id === id);
        if (!item) throw new PlanningError("Item not found", 404);
        if (change.action === "remove") items = items.filter((i) => i.id !== id);
        else if (change.action === "edit") {
          if (item.kind !== change.item.kind) throw new PlanningError("Keep the item type.");
          items = items.map((i) => (i.id === id ? { ...change.item, id, initiativeId: item.initiativeId } : i));
        } else if (change.action === "move") {
          if (item.kind !== "idea") throw new PlanningError("Milestones are ordered by date.");
          items = moveItem(items, item, change.horizon, change.rank);
        } else {
          if (!teamId || item.kind !== "idea" || item.initiativeId)
            throw new PlanningError("Only unscheduled ideas can be scheduled.");
          scheduled = await insertLinkedInitiative(
            tx,
            {
              workspaceId: ws,
              teamId,
              title: item.title,
              description: item.reason,
              ownerId: user,
              startDate: change.startDate,
              endDate: change.endDate,
            },
            [change.keyResultId],
          );
          item.initiativeId = scheduled.id;
          item.keyResultId = change.keyResultId;
          await tx.insert(auditLogs).values({
            workspaceId: ws,
            userId: user,
            action: "initiative_created",
            entityType: "initiative",
            entityId: scheduled.id,
          });
        }
      }
      await tx
        .update(planning)
        .set({ revision: revision + 1, items })
        .where(eq(planning.workspaceId, ws));
      await tx.insert(auditLogs).values({
        workspaceId: ws,
        userId: user,
        action: "roadmap.planning." + change.action,
        entityType: "roadmap_item",
        entityId: id,
        metadata: { before, after: position(items), ...(scheduled && { startDate: scheduled.startDate, endDate: scheduled.endDate }) },
      });
      return { items, revision: revision + 1, scheduled };
    });
    const { scheduled, ...board } = result;
    if (scheduled) {
      recordInitiativeCreated(scheduled);
      void Promise.all([
        markDashboardStale({ workspaceId: ws }),
        markPlanNarrativeStaleForEntities("initiative", scheduled.id, ws),
        getActiveUserIdsForTeam(scheduled.teamId).then((affectedUserIds) =>
          markTeamDashboardStale({
            workspaceId: ws,
            teamId: scheduled.teamId,
            affectedUserIds,
          }),
        ),
      ]).catch((error) => console.warn("[planning] could not refresh summaries", error));
    }
    res.json({ success: true, data: board });
  } catch (error) {
    if (error instanceof PlanningError) return res.status(error.status).json({ success: false, error: error.message });
    throw error;
  }
});
