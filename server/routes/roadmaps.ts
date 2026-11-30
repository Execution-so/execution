/**
 * Saved roadmaps routes. Thin: storage in server/lib/roadmaps. Any member
 * reads; an editor and up writes. A roadmap in another workspace answers 404.
 */
import { Router, type Response } from "express";
import { z } from "zod";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../db";
import { auditLogs, roadmapViewTypeEnum } from "@shared/schema";
import { ROADMAP_NAME_MAX, roadmapConfigSchema } from "@shared/roadmaps";
import { requireAuth, requireEditor, requireWorkspace } from "../middleware/auth";
import { createAuditLog } from "../storage";
import {
  createRoadmapInWorkspace,
  deleteRoadmapInWorkspace,
  duplicateRoadmapInWorkspace,
  ensureBuiltInRoadmap,
  getRoadmapInWorkspace,
  listRoadmapsInWorkspace,
  updateRoadmapInWorkspace,
} from "../lib/roadmaps/storage";
import { getRoadmapShareState, turnOffRoadmapShare, turnOnRoadmapShare } from "../lib/roadmaps/shares";

const router = Router({ mergeParams: true });
router.use(requireAuth, requireWorkspace);

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const name = z.string().trim().min(1).max(ROADMAP_NAME_MAX);
const createBody = z
  .object({ name, viewType: z.enum(roadmapViewTypeEnum.enumValues), config: roadmapConfigSchema.optional() })
  .strict();
const patchBody = z
  .object({ name: name.optional(), config: roadmapConfigSchema.optional() })
  .strict()
  .refine((b) => b.name !== undefined || b.config !== undefined);

const OWNER_GROUP_REFUSAL = "Roadmaps grouped by owner show people's names, so they cannot be shared. Change Group rows by to share.";
const EDIT_AUDIT_WINDOW_MS = 10 * 60 * 1000;

function fail(res: Response, err: unknown) {
  console.error("[roadmaps]", err);
  return res.status(500).json({ success: false, error: "Something went wrong" });
}
const notFound = (res: Response) => res.status(404).json({ success: false, error: "Not found" });

router.get("/", async (req, res) => {
  const q = listQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ success: false, error: "limit is 1 to 100, offset 0 or more" });
  try {
    await ensureBuiltInRoadmap(req.workspaceId!);
    return res.json({ success: true, data: await listRoadmapsInWorkspace(req.workspaceId!, q.data.limit, q.data.offset) });
  } catch (err) {
    return fail(res, err);
  }
});

router.post("/", requireEditor, async (req, res) => {
  const body = createBody.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "A name of 1 to 120 characters and a valid view are required" });
  try {
    const roadmap = await createRoadmapInWorkspace(req.workspaceId!, req.user!.id, {
      name: body.data.name,
      viewType: body.data.viewType,
      config: body.data.config ?? roadmapConfigSchema.parse({}),
    });
    await createAuditLog({ workspaceId: req.workspaceId!, userId: req.user!.id, action: "roadmap.created", entityType: "roadmap", entityId: roadmap.id });
    return res.status(201).json({ success: true, data: roadmap });
  } catch (err) {
    return fail(res, err);
  }
});

router.get("/:id", async (req, res) => {
  try {
    const id = String(req.params.id);
    if (id === "default") await ensureBuiltInRoadmap(req.workspaceId!);
    const roadmap = await getRoadmapInWorkspace(id, req.workspaceId!);
    return roadmap ? res.json({ success: true, data: roadmap }) : notFound(res);
  } catch (err) {
    return fail(res, err);
  }
});

router.patch("/:id", requireEditor, async (req, res) => {
  const body = patchBody.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Send a name of 1 to 120 characters, a valid config, or both" });
  try {
    const id = String(req.params.id);
    const roadmap = await updateRoadmapInWorkspace(id, req.workspaceId!, body.data);
    if (!roadmap) return notFound(res);
    // A rename always logs; config tweaks log once per editor per 10 minutes so dragging a filter does not flood the log.
    let log = body.data.name !== undefined;
    if (!log) {
      const since = new Date(Date.now() - EDIT_AUDIT_WINDOW_MS);
      const recent = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(and(eq(auditLogs.action, "roadmap.updated"), eq(auditLogs.entityId, id), eq(auditLogs.userId, req.user!.id), gt(auditLogs.createdAt, since)))
        .limit(1);
      log = recent.length === 0;
    }
    if (log) await createAuditLog({ workspaceId: req.workspaceId!, userId: req.user!.id, action: "roadmap.updated", entityType: "roadmap", entityId: id });
    return res.json({ success: true, data: roadmap });
  } catch (err) {
    return fail(res, err);
  }
});

router.post("/:id/duplicate", requireEditor, async (req, res) => {
  try {
    const roadmap = await duplicateRoadmapInWorkspace(String(req.params.id), req.workspaceId!, req.user!.id);
    if (!roadmap) return notFound(res);
    await createAuditLog({ workspaceId: req.workspaceId!, userId: req.user!.id, action: "roadmap.created", entityType: "roadmap", entityId: roadmap.id });
    return res.status(201).json({ success: true, data: roadmap });
  } catch (err) {
    return fail(res, err);
  }
});

router.delete("/:id", requireEditor, async (req, res) => {
  try {
    const id = String(req.params.id);
    const result = await deleteRoadmapInWorkspace(id, req.workspaceId!);
    if (result === "not_found") return notFound(res);
    if (result === "built_in") return res.status(400).json({ success: false, error: "The built-in roadmap cannot be deleted." });
    await createAuditLog({ workspaceId: req.workspaceId!, userId: req.user!.id, action: "roadmap.deleted", entityType: "roadmap", entityId: id });
    return res.json({ success: true, data: { id } });
  } catch (err) {
    return fail(res, err);
  }
});

router.get("/:id/share", async (req, res) => {
  try {
    const roadmap = await getRoadmapInWorkspace(String(req.params.id), req.workspaceId!);
    if (!roadmap) return notFound(res);
    return res.json({ success: true, data: await getRoadmapShareState(roadmap.id, req.workspaceId!) });
  } catch (err) {
    return fail(res, err);
  }
});

router.post("/:id/share", requireEditor, async (req, res) => {
  try {
    const roadmap = await getRoadmapInWorkspace(String(req.params.id), req.workspaceId!);
    if (!roadmap) return notFound(res);
    if (roadmap.config.groupBy === "owner") return res.status(409).json({ success: false, error: OWNER_GROUP_REFUSAL });
    return res.json({ success: true, data: await turnOnRoadmapShare(roadmap.id, req.workspaceId!, req.user!.id) });
  } catch (err) {
    return fail(res, err);
  }
});

router.delete("/:id/share", requireEditor, async (req, res) => {
  try {
    const roadmap = await getRoadmapInWorkspace(String(req.params.id), req.workspaceId!);
    if (!roadmap) return notFound(res);
    await turnOffRoadmapShare(roadmap.id, req.workspaceId!, req.user!.id);
    return res.json({ success: true });
  } catch (err) {
    return fail(res, err);
  }
});

export default router;
