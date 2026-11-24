import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireWorkspace } from "../middleware/auth";
import { requireFeature } from "../lib/billing/tier-guard";
import { db } from "../db";
import { strategyEvents, strategyPatterns } from "@shared/schema";
import { eq, and, desc, gte, lte, sql } from "drizzle-orm";

const router = Router({ mergeParams: true });

// All routes require auth + workspace membership
router.use(requireAuth, requireWorkspace);

// ============================================================================
// GET /events — paginated, filterable strategy events
// ============================================================================
router.get("/events", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const {
      eventType,
      entityType,
      entityId,
      startDate,
      endDate,
      page = "1",
      limit = "50",
    } = req.query;

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [eq(strategyEvents.workspaceId, workspaceId)];

    if (eventType) {
      conditions.push(eq(strategyEvents.eventType, eventType as any));
    }
    if (entityType) {
      conditions.push(eq(strategyEvents.entityType, entityType as string));
    }
    if (entityId) {
      conditions.push(eq(strategyEvents.entityId, entityId as string));
    }
    if (startDate) {
      conditions.push(gte(strategyEvents.createdAt, new Date(startDate as string)));
    }
    if (endDate) {
      conditions.push(lte(strategyEvents.createdAt, new Date(endDate as string)));
    }

    const [events, countResult] = await Promise.all([
      db
        .select()
        .from(strategyEvents)
        .where(and(...conditions))
        .orderBy(desc(strategyEvents.createdAt))
        .limit(limitNum)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(strategyEvents)
        .where(and(...conditions)),
    ]);

    const total = Number(countResult[0]?.count ?? 0);

    res.json({
      success: true,
      data: {
        events,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum),
        },
      },
    });
  } catch (error) {
    console.error("Error fetching strategy events:", error);
    res.status(500).json({ success: false, error: "Failed to fetch strategy events" });
  }
});

// ============================================================================
// GET /events/timeline/:entityId — all events for a specific entity
// ============================================================================
router.get("/events/timeline/:entityId", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const entityId = req.params.entityId as string;

    const events = await db
      .select()
      .from(strategyEvents)
      .where(
        and(
          eq(strategyEvents.workspaceId, workspaceId),
          eq(strategyEvents.entityId, entityId),
        )
      )
      .orderBy(desc(strategyEvents.createdAt))
      .limit(100);

    res.json({ success: true, data: events });
  } catch (error) {
    console.error("Error fetching entity timeline:", error);
    res.status(500).json({ success: false, error: "Failed to fetch entity timeline" });
  }
});

// ============================================================================
// GET /patterns: latest computed patterns. The Strategy Graph's own read, so it
// follows the tier; the event log above also feeds the initiative timeline and
// stays open.
// ============================================================================
router.get("/patterns", requireFeature("strategyGraph"), async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const { patternType, teamId } = req.query;

    const conditions = [eq(strategyPatterns.workspaceId, workspaceId)];

    if (patternType) {
      conditions.push(eq(strategyPatterns.patternType, patternType as any));
    }
    if (teamId) {
      conditions.push(eq(strategyPatterns.teamId, teamId as string));
    }

    const patterns = await db
      .select()
      .from(strategyPatterns)
      .where(and(...conditions))
      .orderBy(desc(strategyPatterns.computedAt))
      .limit(50);

    res.json({ success: true, data: patterns });
  } catch (error) {
    console.error("Error fetching strategy patterns:", error);
    res.status(500).json({ success: false, error: "Failed to fetch strategy patterns" });
  }
});

export default router;
