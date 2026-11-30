/**
 * The public read of a shared roadmap. Mounted at /api/shared-roadmaps with no
 * sign in: the token in the body is the whole of the caller's right to read.
 * Turning a link on and off is in routes/roadmaps.ts.
 *
 * A POST, so the token travels in the body and never in an address.
 */
import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { sharedRoadmapLimiter } from "../middleware/rate-limit";
import { readPublicRoadmap } from "../lib/roadmaps/public-roadmap";

const router = Router();

const readSchema = z.object({ token: z.string().min(20).max(200) });

/**
 * Before the limiter, so a 429 is never cached or indexed either. server/index.ts
 * also mounts it ahead of the body parser, whose 400 and 413 answers never reach
 * this router.
 */
export function sharedRoadmapHeaders(_req: Request, res: Response, next: NextFunction) {
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  next();
}
router.use(sharedRoadmapHeaders);

router.post("/read", sharedRoadmapLimiter, async (req: Request, res: Response) => {
  const parsed = readSchema.safeParse(req.body);
  try {
    // A token of the wrong shape, an unknown one and a turned-off one all get this same answer.
    const roadmap = parsed.success ? await readPublicRoadmap(parsed.data.token, new Date()) : null;
    if (!roadmap) return res.status(404).json({ success: false, error: "This link does not open a roadmap" });
    res.json({ success: true, data: roadmap });
  } catch (err) {
    console.error("[shared-roadmaps] read failed:", err);
    res.status(500).json({ success: false, error: "The roadmap could not be read" });
  }
});

export default router;
