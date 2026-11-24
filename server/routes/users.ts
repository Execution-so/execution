import { Router, Request, Response } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "@shared/schema";
import { sanitizeUser } from "../lib/auth";
import { getUser } from "../storage";
import { requireAuth } from "../middleware/auth";
import { validatePreferencesUpdate } from "../lib/users/preferences-validator";
import { validateFeatureFlagsPatch } from "../lib/users/feature-flags-validator";

const router = Router();

// ---------------------------------------------------------------------------
// Feature-flag preferences (jsonb column — C-2c roadmap interactivity)
// ---------------------------------------------------------------------------

/**
 * GET /api/users/me/preferences
 *
 * Returns only the jsonb feature-flag preferences column shape:
 *   { showAllRoadmapDependencies?, roadmapRightClickHintSeen? }
 *
 * No GET existed before — no route collision.
 */
router.get("/me/preferences", requireAuth, async (req: Request, res: Response) => {
  try {
    const row = await db
      .select({ preferences: users.preferences })
      .from(users)
      .where(eq(users.id, req.user!.id))
      .limit(1);
    return res.json({ success: true, data: row[0]?.preferences ?? {} });
  } catch (error) {
    console.error("GET /api/users/me/preferences error:", error);
    return res.status(500).json({ success: false, error: "Failed to load preferences" });
  }
});

/**
 * PATCH /api/users/me/preferences/feature-flags
 *
 * Merges boolean keys into the jsonb `users.preferences` column.
 * Mounted at a distinct sub-path to avoid collision with the flat-column
 * PATCH /api/users/me/preferences below.
 *
 * Allowed keys: FEATURE_FLAG_KEYS (server/lib/users/feature-flags-validator.ts).
 * Rejects unknown keys and non-boolean values.
 */
router.patch(
  "/me/preferences/feature-flags",
  requireAuth,
  async (req: Request, res: Response) => {
    const validation = validateFeatureFlagsPatch(req.body);
    if (!validation.ok) {
      return res.status(400).json({ success: false, error: validation.error });
    }

    try {
      const result = await db
        .update(users)
        .set({
          preferences: sql`${users.preferences} || ${JSON.stringify(validation.patch)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, req.user!.id))
        .returning({ preferences: users.preferences });

      if (result.length === 0) {
        return res.status(404).json({ success: false, error: "User not found" });
      }

      return res.json({ success: true, data: result[0].preferences });
    } catch (error) {
      console.error("PATCH /api/users/me/preferences/feature-flags error:", error);
      return res.status(500).json({ success: false, error: "Failed to update preferences" });
    }
  },
);

// ---------------------------------------------------------------------------
// v2 redesign flat-column preferences (density, defaultView, timezone, etc.)
// ---------------------------------------------------------------------------

/**
 * PATCH /api/users/me/preferences
 *
 * Update the v2 redesign user preferences (tour state, density, default view,
 * timezone, last-visit-strip dismissal). Accepts a partial body — only the
 * fields present in the request are touched. All values may be `null` to
 * clear the preference back to the default.
 */
router.patch("/me/preferences", requireAuth, async (req: Request, res: Response) => {
  const result = validatePreferencesUpdate(req.body);

  if (!result.ok) {
    return res.status(400).json({ success: false, error: result.error });
  }

  try {
    // Split coachmarksSeen out of the typed updates so we can build the
    // jsonb-merge SQL fragment for it. Postgres `||` does atomic shallow-
    // merge (matches existing `preferences` column pattern at line 62).
    const { coachmarksSeen, ...rest } = result.updates;

    let coachmarksSql: ReturnType<typeof sql> | undefined;
    if (coachmarksSeen !== undefined) {
      const isReset = Object.keys(coachmarksSeen).length === 0;
      coachmarksSql = isReset
        ? sql`'{}'::jsonb`
        : sql`${users.coachmarksSeen} || ${JSON.stringify(coachmarksSeen)}::jsonb`;
    }

    await db
      .update(users)
      .set({
        ...rest,
        ...(coachmarksSql !== undefined ? { coachmarksSeen: coachmarksSql as any } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.user!.id));

    const updated = await getUser(req.user!.id);
    if (!updated) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    return res.json({ success: true, data: { user: sanitizeUser(updated) } });
  } catch (error) {
    console.error("PATCH /api/users/me/preferences error:", error);
    return res.status(500).json({ success: false, error: "Failed to update preferences" });
  }
});

export default router;
