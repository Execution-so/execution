/**
 * The edition seam for the plan routes, public side. In this edition a plan
 * stands on its own, and two Key Results link only inside one plan.
 *
 * Light like `edition-pace`: `routes/plans.ts` imports it. The private repo's
 * `server/edition-plans.ts` is typed against this file; the publish job ships
 * this file as `server/edition-plans.ts`.
 */
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { InsertPlan } from "@shared/schema";
import { keyResultsSpanPlans } from "./storage-scoped";

/** Run on POST /plans after requireEditor, before the handler. */
export const planCreateGuards: RequestHandler[] = [];

/** Fields the create body adds to the new plan, past the ones every edition reads. */
export function planFieldsFrom(_body: unknown): Partial<InsertPlan> {
  return {};
}

/** Asked by DELETE /plans/:planId after its own checks: a reason to refuse with 409, or null. */
export async function planDeleteRefusal(_planId: string, _workspaceId: string): Promise<string | null> {
  return null;
}

/** Run on POST /plans/kr-relationships after requireEditor: both Key Results must be in one plan. */
export async function krLinkGuard(req: Request, res: Response, next: NextFunction) {
  try {
    if (await keyResultsSpanPlans(req.workspaceId!, req.body?.krId, req.body?.relatedKrId)) {
      return res.status(400).json({ success: false, error: "Both Key Results must be in the same plan." });
    }
    return next();
  } catch (error) {
    console.error("Key Result link guard error:", error);
    return res.status(500).json({ success: false, error: "Failed to create KR relationship" });
  }
}
