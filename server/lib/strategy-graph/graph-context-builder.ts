import { db } from "../../db";
import { strategyEvents, strategyPatterns } from "@shared/schema";
import { eq, and, desc, gte, ne } from "drizzle-orm";

interface StrategyGraphContext {
  recentActivity: string;
  patternSummary: string;
}

/**
 * Builds a compact strategy graph context string for inclusion in Pace's system prompt.
 * Target budget: ~1000 tokens total.
 */
export async function buildStrategyGraphContext(
  workspaceId: string
): Promise<StrategyGraphContext> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [recentEvents, latestPatterns] = await Promise.all([
    db
      .select()
      .from(strategyEvents)
      .where(
        and(
          eq(strategyEvents.workspaceId, workspaceId),
          gte(strategyEvents.createdAt, sevenDaysAgo),
          // Every agent API call logs one of these. An agent that polls would
          // fill all ten lines with its own calls and push the real work out.
          ne(strategyEvents.eventType, "control_plane_query")
        )
      )
      .orderBy(desc(strategyEvents.createdAt))
      .limit(10),
    db
      .select()
      .from(strategyPatterns)
      .where(eq(strategyPatterns.workspaceId, workspaceId))
      .orderBy(desc(strategyPatterns.computedAt))
      .limit(7), // one per pattern type
  ]);

  // Format recent activity
  let recentActivity = "";
  if (recentEvents.length > 0) {
    const lines = recentEvents.map((e) => {
      const payload = e.payload as Record<string, unknown> | null;
      const label = formatEventType(e.eventType);
      const entity = payload?.title || payload?.name || e.entityType || "";
      const timeAgo = getTimeAgo(e.createdAt);
      return `- ${label}: ${entity} (${timeAgo})`;
    });
    recentActivity = lines.join("\n");
  } else {
    recentActivity = "No recent strategy events in the last 7 days.";
  }

  // Format pattern summary
  let patternSummary = "";
  if (latestPatterns.length > 0) {
    // De-duplicate by pattern type (keep most recent)
    const seen = new Set<string>();
    const unique = latestPatterns.filter((p) => {
      if (seen.has(p.patternType)) return false;
      seen.add(p.patternType);
      return true;
    });

    const lines = unique.map((p) => {
      const data = p.data as Record<string, unknown>;
      return `- ${formatPatternType(p.patternType)}: ${summarizePatternData(p.patternType, data)}`;
    });
    patternSummary = lines.join("\n");
  } else {
    patternSummary = "No computed patterns yet.";
  }

  return { recentActivity, patternSummary };
}

function formatEventType(type: string): string {
  const map: Record<string, string> = {
    okr_created: "OKR created",
    okr_modified: "OKR modified",
    okr_achieved: "OKR achieved",
    initiative_created: "Initiative created",
    initiative_completed: "Initiative completed",
    initiative_blocked: "Initiative BLOCKED",
    initiative_unblocked: "Initiative unblocked",
    initiative_cancelled: "Initiative cancelled",
    checkin_submitted: "Check-in submitted",
    plan_created: "Plan created",
    plan_completed: "Plan completed",
    plan_archived: "Plan archived",
    alignment_created: "KR alignment created",
    alignment_removed: "KR alignment removed",
    document_uploaded: "Document uploaded",
    document_processed: "Document processed",
  };
  return map[type] || type.replace(/_/g, " ");
}

function formatPatternType(type: string): string {
  const map: Record<string, string> = {
    velocity_trend: "Velocity Trend",
    okr_achievement_rate: "OKR Achievement",
    initiative_completion_rate: "Initiative Completion",
    blocker_pattern: "Blocker Pattern",
    checkin_compliance: "Check-in Compliance",
    strategy_change_velocity: "Strategy Change Velocity",
    strategic_drift: "Strategic Drift Score",
    estimation_accuracy: "Estimation Accuracy",
  };
  return map[type] || type;
}

function summarizePatternData(type: string, data: Record<string, unknown>): string {
  switch (type) {
    case "velocity_trend":
      return `avg ${data.average ?? "N/A"} pts, trend ${data.trend ?? "flat"} (${data.dataPoints ?? 0} weeks)`;
    case "okr_achievement_rate":
      return `${data.achievementRate ?? 0}% achieved (${data.achieved ?? 0}/${data.total ?? 0} KRs)`;
    case "initiative_completion_rate":
      return `${data.completionRate ?? 0}% completed, ${data.blocked ?? 0} blocked`;
    case "blocker_pattern":
      return `${data.blockedCount ?? 0} blocked, ${data.unblockedCount ?? 0} unblocked (net: ${data.netBlockers ?? 0})`;
    case "checkin_compliance":
      return `${data.complianceRate ?? 0}% of active KRs have recent check-ins`;
    case "strategy_change_velocity":
      return `${data.totalModifications ?? 0} OKR modifications across ${data.uniqueEntitiesModified ?? 0} entities`;
    case "strategic_drift":
      return `avg drift score ${data.averageScore ?? 0}/100, ${data.highSeverityCount ?? 0} high-severity findings`;
    case "estimation_accuracy":
      return `${data.accuracyRate ?? 0}% on-time (${data.onTime ?? 0}/${data.total ?? 0} initiatives)`;
    default:
      return JSON.stringify(data).slice(0, 100);
  }
}

function getTimeAgo(date: Date): string {
  const now = Date.now();
  const diffMs = now - date.getTime();
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
