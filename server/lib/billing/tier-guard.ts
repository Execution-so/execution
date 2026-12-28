/**
 * Tier checks: Express middleware for routes, and workspaceHasFeature for
 * code with no request to guard (scheduled jobs, Pace, hooks a free route
 * fires). What each tier gets is the table in tier-config.ts.
 *
 * A refused request answers 403 with `upgradeUrl`. Nothing here deletes or
 * hides stored data: a workspace that moves down a tier keeps every row and
 * gets it back when it moves up again.
 */

import { Request, Response, NextFunction } from "express";
import { db } from "../../db";
import { workspaces, agentActions, teams, users } from "@shared/schema";
import { eq, and, gte, inArray, ne, notExists, sql } from "drizzle-orm";
import {
  type SubscriptionTier,
  type TierFeature,
  CONNECTOR_FEATURE,
  isTierFeatureEnabled,
  getTierConfig,
  tiersWithFeature,
} from "./tier-config";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { startOfUtcMonth } from "../utc-month";
import { lockedWorkspaceSql } from "./trial-manager";

const APP_URL = process.env.APP_URL || "http://localhost:3000";
const upgradeUrl = `${APP_URL}/settings?section=billing`;

/** The workspace's tier. A workspace that cannot be found reads as free. */
export async function getWorkspaceTier(workspaceId: string): Promise<SubscriptionTier> {
  const [workspace] = await db
    .select({ subscriptionTier: workspaces.subscriptionTier })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return (workspace?.subscriptionTier || "free") as SubscriptionTier;
}

export async function workspaceHasFeature(workspaceId: string, feature: TierFeature): Promise<boolean> {
  return isTierFeatureEnabled(await getWorkspaceTier(workspaceId), feature);
}

/** The workspaces whose tier includes a feature. A scheduled job runs for these and never touches the rest. */
export async function workspacesWithFeature(feature: TierFeature): Promise<{ id: string; name: string }[]> {
  const tiers = tiersWithFeature(feature);
  if (tiers.length === 0) return [];
  return db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(and(inArray(workspaces.subscriptionTier, tiers), sql`not ${sql.raw(lockedWorkspaceSql("workspaces"))}`));
}

/**
 * A middleware that looks up the workspace's tier and asks `refusal` for the
 * 403 body, or null to let the request through. Must run after
 * requireWorkspace.
 */
function tierGuard(
  label: string,
  refusal: (tier: SubscriptionTier, workspaceId: string, req: Request) => Promise<object | null> | object | null,
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const workspaceId = req.workspaceId;
    if (!workspaceId) {
      return res.status(403).json({ error: "Workspace access required" });
    }
    try {
      const currentTier = await getWorkspaceTier(workspaceId);
      const body = await refusal(currentTier, workspaceId, req);
      if (body) return res.status(403).json({ ...body, currentTier, upgradeUrl });
      next();
    } catch (error) {
      console.error(`${label} guard error:`, error);
      return res.status(500).json({ error: "Internal server error" });
    }
  };
}

/**
 * Requires a feature of the workspace's tier.
 *
 * Usage: router.use(requireAuth, requireWorkspace, requireFeature("predictiveIntelligence"))
 */
export function requireFeature(feature: TierFeature) {
  return tierGuard("Feature", (tier) =>
    isTierFeatureEnabled(tier, feature) ? null : { error: "Feature not available on your plan", feature },
  );
}

/**
 * requireFeature for the requests `when` picks out, such as a body that asks
 * for the paid variant of a free route. Every other request passes.
 *
 * Usage: router.post("/", requireEditor, requireFeatureWhen("documents", (req) => !!req.body?.fileId), handler)
 */
export function requireFeatureWhen(feature: TierFeature, when: (req: Request) => boolean | Promise<boolean>) {
  const guard = requireFeature(feature);
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      return (await when(req)) ? guard(req, res, next) : next();
    } catch (error) {
      console.error("Feature guard error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  };
}

/**
 * Requires the tier that connects the tool named by `:type`.
 *
 * Usage: router.post("/:type/connect", requireAdmin, requireConnector(), handler)
 */
export function requireConnector() {
  return (req: Request, res: Response, next: NextFunction) => {
    const feature = CONNECTOR_FEATURE[String(req.params.type)];
    return feature ? requireFeature(feature)(req, res, next) : next();
  };
}

/** How many teams the workspace has, the default one and sub-teams included. */
async function countTeams(workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(teams)
    .where(eq(teams.workspaceId, workspaceId));
  return row?.count ?? 0;
}

/** True when the workspace's tier has room for one more team. */
export async function canAddTeam(workspaceId: string): Promise<boolean> {
  const limit = getTierConfig(await getWorkspaceTier(workspaceId)).maxTeams;
  return limit === -1 || (await countTeams(workspaceId)) < limit;
}

/**
 * Enforces the tier's team limit on a route that creates a team.
 *
 * Usage: router.post("/", requireAdmin, requireTeamLimit(), handler)
 */
export function requireTeamLimit() {
  return tierGuard("Team limit", async (tier, workspaceId) => {
    const limit = getTierConfig(tier).maxTeams;
    if (limit === -1) return null;
    const currentCount = await countTeams(workspaceId);
    return currentCount < limit ? null : { error: "Team limit reached", currentCount, limit };
  });
}

/**
 * Enforces the workspace's monthly agent action limit.
 *
 * Usage: router.post("/:id/approve", requireAgentActionLimit(), handler)
 */
export function requireAgentActionLimit() {
  return tierGuard("Agent action limit", async (tier, workspaceId, req) => {
    const limit = getTierConfig(tier).maxAgentActionsPerMonth;
    if (limit === -1) return null;

    // Approving an agent member's proposal is never held by the limit it does not count toward.
    const actionId = req.params?.id;
    if (typeof actionId === "string") {
      const [initiator] = await db
        .select({ kind: users.kind })
        .from(agentActions)
        .innerJoin(users, eq(users.id, agentActions.initiatedByUserId))
        .where(and(eq(agentActions.id, actionId), eq(agentActions.workspaceId, workspaceId)))
        .limit(1);
      if (initiator?.kind === "agent") return null;
    }

    const [countResult] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(agentActions)
      .where(
        and(
          eq(agentActions.workspaceId, workspaceId),
          gte(agentActions.createdAt, startOfUtcMonth()),
          // F3 P5: the limit measures what people ask for; Pace's own
          // nightly proposals would otherwise lock pro out mid-month.
          ne(agentActions.initiatedByUserId, PACE_SYSTEM_USER_ID),
          // Decision 0015: an agent member's proposals do not count either.
          notExists(
            db.select({ one: sql`1` }).from(users)
              .where(and(eq(users.id, agentActions.initiatedByUserId), eq(users.kind, "agent"))),
          ),
        ),
      );

    const currentCount = countResult?.count ?? 0;
    return currentCount < limit ? null : { error: "Monthly agent action limit reached", currentCount, limit };
  });
}
