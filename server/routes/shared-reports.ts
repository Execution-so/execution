/**
 * The public read of a shared report. Mounted at /api/shared-reports with no
 * sign in: the token in the body is the whole of the caller's right to read.
 * Making, listing and revoking links is in routes/github-pull-requests.ts.
 *
 * A POST, so the token travels in the body and never in an address: this
 * server's request log, the proxy in front of it and a Referer header all
 * record addresses.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { sharedReportLimiter } from "../middleware/rate-limit";
import { readSharedReport } from "../lib/shared-report";

const router = Router();

const readSchema = z.object({ token: z.string().min(20).max(200) });

router.post("/read", sharedReportLimiter, async (req: Request, res: Response) => {
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  const parsed = readSchema.safeParse(req.body);
  try {
    // A token of the wrong shape, an unknown one, an expired one and a revoked
    // one all get this same answer.
    const report = parsed.success ? await readSharedReport(parsed.data.token) : null;
    if (!report) return res.status(404).json({ success: false, error: "This link does not open a report" });
    res.json({ success: true, data: report });
  } catch (err) {
    console.error("[shared-reports] read failed:", err);
    res.status(500).json({ success: false, error: "The report could not be read" });
  }
});

export default router;
