/**
 * Saved roadmaps routes. Thin: storage in server/lib/roadmaps. Any member
 * reads; an editor and up writes. A roadmap in another workspace answers 404.
 */
import { Router, type Response } from "express";
import { z } from "zod";
import { roadmapViewTypeEnum } from "@shared/schema";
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
import { readReview, reviewRequest } from "../lib/roadmaps/review";
import { planningRoutes } from "./roadmap-planning";
import { previewRoadmap } from "../lib/roadmaps/public-roadmap";
import { getRoadmapShareState, turnOffRoadmapShare, turnOnRoadmapShare } from "../lib/roadmaps/shares";

const router = Router({ mergeParams: true });
router.use(requireAuth, requireWorkspace);
router.use(planningRoutes);

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const name = z.string().trim().min(1).max(ROADMAP_NAME_MAX);
const createBody = z
  .object({ name, viewType: z.enum(roadmapViewTypeEnum.enumValues), config: roadmapConfigSchema.optional() })
  .strict();
const patchBody = z
  .object({ name: name.optional(), config: roadmapConfigSchema.optional(), revision: z.number().int().nonnegative().optional() })
  .strict()
  .refine((b) => b.name !== undefined || b.config !== undefined);

const OWNER_GROUP_REFUSAL = "Roadmaps grouped by owner show people's names, so they cannot be shared. Change Group rows by to share.";

function fail(res: Response, err: unknown) {
  console.error("[roadmaps]", err);
  return res.status(500).json({ success: false, error: "Something went wrong" });
}
const notFound = (res: Response) => res.status(404).json({ success: false, error: "Not found" });

// Read-only POST keeps the selected work out of URLs, access logs and public links.
router.post("/workspace/review", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const input = reviewRequest.safeParse(req.body);
  if (!input.success)
    return res.status(400).json({ success: false, error: "Check the selected work and history period." });
  try {
    const data = await readReview(req.workspaceId!, input.data);
    return data ? res.json({ success: true, data }) : notFound(res);
  } catch (error) {
    return fail(res, error);
  }
});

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
    const roadmap = await updateRoadmapInWorkspace(id, req.workspaceId!, body.data, req.user!.id);
    if (!roadmap && body.data.config && await getRoadmapInWorkspace(id, req.workspaceId!)) {
      return res.status(409).json({ success: false, error: "This view changed. Reload the saved settings before editing again." });
    }
    if (!roadmap) return notFound(res);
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

router.get("/:id/share/preview", requireEditor, async (req, res) => {
  try {
    if (process.env.DISABLE_ROADMAP_SHARING === "true")
      return res.status(403).json({ success: false, error: "Public roadmap links are disabled on this server." });
    const roadmap = await getRoadmapInWorkspace(String(req.params.id), req.workspaceId!);
    if (!roadmap) return notFound(res);
    const { view, stamp } = await previewRoadmap(roadmap.id, req.workspaceId!, req.query.drafts === "true");
    return res.set("Cache-Control", "no-store").json({ success: true, data: { view, stamp } });
  } catch (err) {
    return fail(res, err);
  }
});

router.post("/:id/share", requireEditor, async (req, res) => {
  try {
    const roadmap = await getRoadmapInWorkspace(String(req.params.id), req.workspaceId!);
    if (!roadmap) return notFound(res);
    if (roadmap.config.groupBy === "owner") return res.status(409).json({ success: false, error: OWNER_GROUP_REFUSAL });
    if (process.env.DISABLE_ROADMAP_SHARING === "true")
      return res.status(403).json({ success: false, error: "Public roadmap links are disabled." });
    const preview = await previewRoadmap(roadmap.id, req.workspaceId!, req.body?.includeDrafts === true);
    if (preview.view?.status !== "ok" || preview.stamp !== req.body?.stamp)
      return res.status(409).json({ success: false, error: "Review the current preview before sharing." });
    return res.json({
      success: true,
      data: await turnOnRoadmapShare(roadmap.id, req.workspaceId!, req.user!.id, preview.approved),
    });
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
