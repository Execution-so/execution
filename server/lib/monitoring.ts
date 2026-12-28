import { isWorkspaceLocked } from "./billing/trial-manager";
import {
  getWorkspacePlans,
  getPlanObjectives,
  getObjectiveKeyResults,
  getWorkspaceInitiatives,
  recentInsightExists,
  createPulseInsight,
  getWorkspace,
} from "../storage";
import { onInsightRaised, onHighSeverityInsights, runDriftRadarPass, type EditionInsight } from "../edition";
import { db } from "../db";
import { krCheckins } from "@shared/schema";
import { eq, desc } from "drizzle-orm";
import { cadenceDays, isCheckinStale } from "./checkin-cadence";

/**
 * Proactive monitoring agent that checks workspace health
 * and generates pulse insights for issues found.
 */
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function runProactiveMonitoring(workspaceId: string): Promise<void> {
  // Gate 1: workspace-level Pace kill switch (per design review decision 7).
  // If Pace is disabled, skip the entire proactive insight pass — no inserts,
  // no Slack/email fan-out, no Drift Radar alert emission. The Drift Radar
  // recompute itself still happens elsewhere (background job); only the
  // insight-emission side-effects are suppressed here.
  // Order matters per eng review fix 1.5: workspace gate first, then per-user
  // pref gates (which live downstream in sendAlertEmailIfRealtime).
  const workspace = await getWorkspace(workspaceId);
  // A locked workspace (trial ended unpaid) gets no insights and no Slack forward.
  if (!workspace || !workspace.paceEnabled || isWorkspaceLocked(workspace)) return;

  const plans = await getWorkspacePlans(workspaceId);
  const now = new Date();
  const newHighSeverityInsights: EditionInsight[] = [];

  // Check all KRs across plans
  for (const plan of plans) {
    const objectives = await getPlanObjectives(plan.id);

    for (const obj of objectives) {
      const krs = await getObjectiveKeyResults(obj.id);
      await delay(200); // small pause between objectives to avoid DB pressure

      for (const kr of krs) {
        // Check 1: KRs with no check-in in > 7 days
        const latestCheckin = await db
          .select()
          .from(krCheckins)
          .where(eq(krCheckins.keyResultId, kr.id))
          .orderBy(desc(krCheckins.createdAt))
          .limit(1);

        const lastCheckinDate = latestCheckin[0]?.createdAt;
        const staleDays = cadenceDays(workspace.defaultCheckinCadence);
        const hasStaleCheckin = isCheckinStale(lastCheckinDate, workspace.defaultCheckinCadence, now);

        if (hasStaleCheckin && kr.status !== "achieved" && kr.status !== "not_started") {
          const exists = await recentInsightExists(workspaceId, kr.id, "reminder");
          if (!exists) {
            await createPulseInsight({
              workspaceId,
              insightType: "reminder",
              title: `"${kr.title}" has no recent check-in`,
              description: `This key result hasn't been updated in over ${staleDays} days. Consider checking in to keep progress visible.`,
              severity: "medium",
              relatedEntityType: "key_result",
              relatedEntityId: kr.id,
            });
          }
        }

        // Check 2: KRs with at_risk or behind status
        if (kr.status === "at_risk" || kr.status === "behind") {
          const severity = kr.status === "behind" ? "high" : "medium";
          const exists = await recentInsightExists(workspaceId, kr.id, "risk");
          if (!exists) {
            const insightTitle = `"${kr.title}" is ${kr.status === "behind" ? "behind schedule" : "at risk"}`;
            const insightDesc = `This key result is marked as ${kr.status}. Review progress and consider adjusting the plan.`;
            const [krInsight] = await createPulseInsight({
              workspaceId,
              insightType: "risk",
              title: insightTitle,
              description: insightDesc,
              severity,
              relatedEntityType: "key_result",
              relatedEntityId: kr.id,
            });
            if (severity === "high" && krInsight) {
              newHighSeverityInsights.push({ id: krInsight.id, insightType: "risk", title: insightTitle, description: insightDesc, severity, relatedEntityType: "key_result", relatedEntityId: kr.id });
            }
            onInsightRaised(workspaceId, "kr_at_risk", { title: insightTitle, description: insightDesc, severity }, kr.ownerId);
          }
        }
      }
    }
  }

  // Check initiatives
  const initiatives = await getWorkspaceInitiatives(workspaceId);

  for (const init of initiatives) {
    // Check 3: Blocked initiatives
    if (init.status === "blocked") {
      const exists = await recentInsightExists(workspaceId, init.id, "blocker");
      if (!exists) {
        const insightTitle = `"${init.title}" is blocked`;
        const insightDesc = `This initiative is currently blocked. Identify and resolve the blocker to keep execution on track.`;
        const [blockerInsight] = await createPulseInsight({
          workspaceId,
          insightType: "blocker",
          title: insightTitle,
          description: insightDesc,
          severity: "high",
          relatedEntityType: "initiative",
          relatedEntityId: init.id,
        });
        if (blockerInsight) {
          newHighSeverityInsights.push({ id: blockerInsight.id, insightType: "blocker", title: insightTitle, description: insightDesc, severity: "high", relatedEntityType: "initiative", relatedEntityId: init.id });
        }
        onInsightRaised(workspaceId, "initiative_blocked", { title: insightTitle, description: insightDesc, severity: "high" }, init.ownerId);
      }
    }

    // Check 4: Overdue initiatives (past endDate and not completed)
    if (init.endDate && init.status !== "completed" && init.status !== "cancelled") {
      const endDate = new Date(init.endDate);
      if (endDate < now) {
        const exists = await recentInsightExists(workspaceId, init.id, "risk");
        if (!exists) {
          const insightTitle = `"${init.title}" is past its target date`;
          const insightDesc = `This initiative was due by ${init.endDate} but is not yet completed. Consider updating the timeline or prioritizing completion.`;
          const [overdueInsight] = await createPulseInsight({
            workspaceId,
            insightType: "risk",
            title: insightTitle,
            description: insightDesc,
            severity: "high",
            relatedEntityType: "initiative",
            relatedEntityId: init.id,
          });
          if (overdueInsight) {
            newHighSeverityInsights.push({ id: overdueInsight.id, insightType: "risk", title: insightTitle, description: insightDesc, severity: "high", relatedEntityType: "initiative", relatedEntityId: init.id });
          }
          onInsightRaised(workspaceId, "initiative_overdue", { title: insightTitle, description: insightDesc, severity: "high" }, init.ownerId);
        }
      }
    }
  }

  // Paid edition: Drift Radar recomputes findings and raises an insight per
  // alertable one.
  newHighSeverityInsights.push(...(await runDriftRadarPass(workspaceId)));

  // Paid edition: forward high-severity insights to Slack if the bot is enabled
  if (newHighSeverityInsights.length > 0) {
    onHighSeverityInsights(workspaceId, newHighSeverityInsights).catch((err) =>
      console.error("[Monitoring] Failed to forward insights to Slack:", err)
    );
  }
}
