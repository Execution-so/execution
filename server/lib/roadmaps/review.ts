import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  auditLogs as log,
  githubPullRequests as prs,
  initiativeDependencies as deps,
  initiativeKrLinks as links,
  initiatives as work,
  keyResults as goals,
  krCheckins as checks,
  objectives,
  plans,
  roadmaps,
  tasks,
  teams,
  users,
} from "@shared/schema";
import type { RoadmapReview, ReviewChange, Outcome } from "@shared/roadmap-review";
import { z } from "zod";

export const reviewRequest = z
  .object({
    initiativeIds: z.array(z.string().uuid()).max(1000),
    roadmapId: z.string().uuid().optional(),
    planning: z.boolean().optional(),
    days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  })
  .strict();

const labels = new Map(
  Object.entries({
    initiative_created: "Created initiative",
    initiative_updated: "Updated initiative",
    "initiative.key_result_changed": "Changed Key Result",
    initiative_assignee_changed: "Changed assignees",
    "initiative.dependency_added": "Added blocker",
    "initiative.dependency_removed": "Removed blocker",
    "roadmap.created": "Created roadmap",
    "roadmap.updated": "Saved roadmap",
    "roadmap.shared": "Created share link",
    "roadmap.unshared": "Revoked share link",
    "roadmap.planning.add": "Added to plan",
    "roadmap.planning.edit": "Edited plan",
    "roadmap.planning.remove": "Removed from plan",
    "roadmap.planning.move": "Moved priority",
    "roadmap.planning.rank": "Ranked initiative",
    "roadmap.planning.schedule": "Scheduled initiative",
  }),
);
const fields = new Map(
  Object.entries({
    title: "Title",
    startDate: "Start",
    endDate: "Finish",
    status: "Status",
    progressPercentage: "Progress",
    groupBy: "Grouping",
    colorBy: "Color",
    zoom: "Zoom",
    showInactiveLanes: "Show inactive rows",
  }),
);
const safeText = (v: unknown) => (typeof v === "string" ? v.slice(0, 255) : "");
const display = (v: unknown) =>
  ["string", "number", "boolean"].includes(typeof v) ? String(v).slice(0, 255).replaceAll("_", " ") : "";
const pair = (a: string, b: string) => [a, b].filter(Boolean).join(" → ");

// The audit log can contain entire patch bodies. Only project known display fields.
function describe(action: string, metadata: unknown, subject: string) {
  const m = (metadata ?? {}) as Record<string, unknown>;
  if (action.startsWith("roadmap.planning.")) {
    const before = m.before as { title?: string; position?: string } | undefined;
    const after = m.after as typeof before;
    const a = safeText(before?.title),
      b = safeText(after?.title);
    // Planning writes store a calendar date for a milestone and a horizon
    // plus rank for a priority. Keep generic labels for older, incomplete rows.
    const position = safeText(after?.position) || safeText(before?.position);
    const milestone = /^\d{4}-\d{2}-\d{2}$/.test(position);
    const priority = /^(Now|Next|Later) #\d+$/.test(position);
    let event = labels.get(action)!;
    if (milestone) {
      if (action === "roadmap.planning.add") event = "Added milestone";
      if (action === "roadmap.planning.edit") event = "Edited milestone";
      if (action === "roadmap.planning.remove") event = "Removed milestone";
    } else if (priority) {
      if (action === "roadmap.planning.add") event = "Added idea";
      if (action === "roadmap.planning.edit") event = a && b && a !== b ? "Renamed priority" : "Edited priority";
      if (action === "roadmap.planning.remove") event = "Removed priority only (no schedule change)";
    }
    return {
      action: event,
      subject: (a && b && a !== b ? pair(a, b) : b || a) || "Planning board",
      detail: [
        before?.position === after?.position
          ? safeText(after?.position)
          : pair(safeText(before?.position), safeText(after?.position)),
        safeText(m.startDate) && safeText(m.startDate) + " to " + safeText(m.endDate),
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  const parts: string[] = [];
  if (action === "roadmap.updated" && m.toName) parts.push(pair(safeText(m.fromName), safeText(m.toName)));
  for (const change of Array.isArray(m.changes) ? m.changes : []) {
    const key = change?.field;
    if (fields.has(key)) parts.push(fields.get(key) + " " + pair(display(change.from), display(change.to)));
    else if (key === "filters") parts.push("Filters changed");
    else if (key === "card") parts.push("Card details changed");
    else if (key === "ownerId") parts.push("Owner changed");
    else if (key === "teamId") parts.push("Team changed");
  }
  if (action === "initiative_updated" && !m.changes) {
    for (const key of ["status", "startDate", "endDate", "progressPercentage"])
      if (display(m[key])) parts.push(fields.get(key) + " " + display(m[key]));
  }
  if (action === "roadmap.updated" && typeof m.revision === "number") parts.push("Revision " + m.revision);
  if (action.startsWith("initiative.dependency_")) parts.push(safeText(m.blocker));
  return { action: labels.get(action)!, subject, detail: parts.join(" · ") };
}
const nodeFields = {
  id: work.id,
  title: work.title,
  status: work.status,
  startDate: work.startDate,
  endDate: work.endDate,
};
export async function readReview(ws: string, request: z.infer<typeof reviewRequest>): Promise<RoadmapReview | null> {
  const now = new Date();
  const ids = Array.from(new Set(request.initiativeIds));
  const [map] = request.roadmapId
    ? await db
        .select({ name: roadmaps.name })
        .from(roadmaps)
        .where(and(eq(roadmaps.id, request.roadmapId), eq(roadmaps.workspaceId, ws)))
    : [];
  if (request.roadmapId && !map) return null;
  const rows = await db
    .select({
      ...nodeFields,
      source: work.externalIntegrationType,
      link: work.externalLink,
      sync: work.externalLastSyncedAt,
    })
    .from(work)
    .where(and(eq(work.workspaceId, ws), inArray(work.id, ids)))
    .orderBy(work.title, work.id);
  if (rows.length !== ids.length) return null;
  const title = new Map(rows.map((r) => [r.id, r.title]));
  const [edges, linkedTasks, goalLinks, history] = await Promise.all([
    ids.length
      ? db
          .select({ fromInitiativeId: deps.fromInitiativeId, toInitiativeId: deps.toInitiativeId })
          .from(deps)
          .where(eq(deps.workspaceId, ws))
      : [],
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        initiativeId: tasks.initiativeId,
        status: tasks.status,
        completedAt: tasks.completedAt,
        teamKey: teams.taskKey,
        number: tasks.number,
      })
      .from(tasks)
      .innerJoin(teams, and(eq(teams.id, tasks.teamId), eq(teams.workspaceId, ws)))
      .where(and(eq(tasks.workspaceId, ws), inArray(tasks.initiativeId, ids)))
      .orderBy(desc(tasks.updatedAt), tasks.id),
    db
      .select({
        initiativeId: links.initiativeId,
        id: goals.id,
        planId: plans.id,
        title: goals.title,
        baseline: goals.baseline,
        current: goals.currentValue,
        target: goals.target,
        unit: goals.unit,
        source: goals.dataSource,
      })
      .from(links)
      .innerJoin(goals, eq(links.keyResultId, goals.id))
      .innerJoin(objectives, eq(goals.objectiveId, objectives.id))
      .innerJoin(plans, and(eq(plans.id, objectives.planId), eq(plans.workspaceId, ws)))
      .where(inArray(links.initiativeId, ids))
      .orderBy(goals.title, goals.id),
    db
      .select({
        id: log.id,
        at: log.createdAt,
        actor: users.fullName,
        kind: log.actorKind,
        action: log.action,
        entityId: log.entityId,
        metadata: log.metadata,
      })
      .from(log)
      .leftJoin(users, eq(log.userId, users.id))
      .where(
        and(
          eq(log.workspaceId, ws),
          inArray(log.action, Array.from(labels.keys())),
          gte(log.createdAt, new Date(now.getTime() - request.days * 86400000)),
          or(
            and(eq(log.entityType, "initiative"), inArray(log.entityId, ids)),
            request.roadmapId ? and(eq(log.entityType, "roadmap"), eq(log.entityId, request.roadmapId)) : undefined,
            request.planning ? eq(log.entityType, "roadmap_item") : undefined,
          ),
        ),
      )
      .orderBy(desc(log.createdAt), desc(log.id))
      .limit(101),
  ]);
  const outcomes = new Map<string, Outcome>();
  for (const { initiativeId, ...goal } of goalLinks) {
    if (!outcomes.has(goal.id)) outcomes.set(goal.id, { ...goal, initiativeIds: [], measurements: [] });
    outcomes.get(goal.id)!.initiativeIds.push(initiativeId);
  }
  const goalIds = Array.from(outcomes.keys());
  const taskIds = new Set(linkedTasks.map((t) => t.id));
  // Only follow downstream paths and immediate predecessors of the selected work.
  const adjacency = new Map<string, string[]>(),
    related = new Set<string>();
  for (const e of edges) {
    const list = adjacency.get(e.fromInitiativeId) ?? [];
    list.push(e.toInitiativeId);
    adjacency.set(e.fromInitiativeId, list);
    if (title.has(e.toInitiativeId)) related.add(e.fromInitiativeId);
  }
  const reachable = new Set(ids);
  reachable.forEach((id) => {
    for (const child of adjacency.get(id) ?? []) {
      reachable.add(child);
      related.add(child);
    }
  });
  const ranked = db
    .select({
      goalId: checks.keyResultId,
      value: checks.newValue,
      at: checks.createdAt,
      n: sql<number>`row_number() over (partition by ${checks.keyResultId} order by ${checks.createdAt} desc,${checks.id} desc)`.as(
        "n",
      ),
    })
    .from(checks)
    .where(and(inArray(checks.keyResultId, goalIds), eq(checks.visibility, "public")))
    .as("recent");
  const [neighbors, observations, pulls] = await Promise.all([
    db
      .select(nodeFields)
      .from(work)
      .where(
        and(
          eq(work.workspaceId, ws),
          inArray(
            work.id,
            Array.from(related).filter((i) => !title.has(i)),
          ),
        ),
      ),
    db
      .select()
      .from(ranked)
      .where(sql`${ranked.n} <= 6`)
      .orderBy(ranked.n),
    db
      .select({
        repo: prs.repoFullName,
        number: prs.number,
        title: prs.title,
        state: prs.state,
        mergedAt: prs.mergedAt,
        activity: prs.lastActivityAt,
        taskId: prs.taskId,
        goalId: prs.keyResultId,
      })
      .from(prs)
      .where(
        and(
          eq(prs.workspaceId, ws),
          or(
            inArray(
              prs.taskId,
              db
                .select({ id: tasks.id })
                .from(tasks)
                .where(and(eq(tasks.workspaceId, ws), inArray(tasks.initiativeId, ids))),
            ),
            inArray(prs.keyResultId, goalIds),
          ),
        ),
      )
      .orderBy(desc(prs.lastActivityAt), prs.id),
  ]);
  const known = new Set([...ids, ...neighbors.map((n) => n.id)]);
  for (const c of observations) outcomes.get(c.goalId)!.measurements.push({ value: c.value, at: c.at.toISOString() });
  const changes: ReviewChange[] = history.slice(0, 100).map((h) => ({
    id: h.id,
    ...(h.action.startsWith("roadmap.planning.") && h.entityId ? { planningItemId: h.entityId } : {}),
    at: h.at.toISOString(),
    actor: h.kind === "pace" ? "Pace" : h.actor || "Former member",
    ...describe(h.action, h.metadata, title.get(h.entityId ?? "") ?? map?.name ?? "Roadmap"),
  }));
  return {
    asOf: now.toISOString(),
    work: rows.map((w) => ({
      ...w,
      sync: w.sync?.toISOString() ?? null,
      link: w.link?.startsWith("https://") ? w.link : null,
    })),
    neighbors,
    edges: edges.filter((e) => known.has(e.fromInitiativeId) && known.has(e.toInitiativeId)),
    tasks: linkedTasks.map(({ number, teamKey, initiativeId, completedAt, ...t }) => ({
      ...t,
      key: teamKey ? teamKey + "-" + number : null,
      initiativeId: initiativeId!,
      completedAt: completedAt?.toISOString() ?? null,
    })),
    pulls: pulls.map((p) => ({
      ...p,
      taskId: p.taskId && taskIds.has(p.taskId) ? p.taskId : null,
      goalId: p.goalId && outcomes.has(p.goalId) ? p.goalId : null,
      mergedAt: p.mergedAt?.toISOString() ?? null,
      activity: p.activity.toISOString(),
    })),
    changes,
    moreHistory: history.length > 100,
    outcomes: Array.from(outcomes.values()),
  };
}
