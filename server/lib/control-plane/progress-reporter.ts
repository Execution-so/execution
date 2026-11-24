import { eq } from "drizzle-orm";
import { db } from "../../db";
import { initiativeKrLinks } from "@shared/schema";
import {
  getInitiative,
  createKRCheckin,
} from "../../storage";
import { logStrategyEvent } from "../strategy-graph/event-logger";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";

interface ProgressInput {
  initiativeId: string;
  progressUpdate?: string;
  metrics?: Array<{
    keyResultId: string;
    currentValue: number;
    note?: string;
  }>;
}

interface KRUpdate {
  keyResultId: string;
  newValue: number;
}

export interface ProgressReportResult {
  initiative: {
    id: string;
    title: string;
    status: string;
  };
  krUpdates: KRUpdate[];
  message: string;
}

/**
 * Null when the initiative is not in this workspace. Another workspace's
 * initiative and one that does not exist look the same to the caller.
 */
export async function reportProgress(
  workspaceId: string,
  input: ProgressInput
): Promise<ProgressReportResult | null> {
  const initiative = await getInitiative(input.initiativeId);
  if (!initiative || initiative.workspaceId !== workspaceId) return null;

  const krUpdates: KRUpdate[] = [];

  // Get linked KR IDs for this initiative
  const links = await db
    .select()
    .from(initiativeKrLinks)
    .where(eq(initiativeKrLinks.initiativeId, initiative.id));

  if (input.metrics && input.metrics.length > 0) {
    const linkedKrIds = new Set(links.map((l) => l.keyResultId));

    for (const metric of input.metrics) {
      // Verify this KR is linked to the initiative
      if (!linkedKrIds.has(metric.keyResultId)) {
        continue;
      }

      // Create a check-in for the KR
      await createKRCheckin({
        keyResultId: metric.keyResultId,
        // user_id is a foreign key and an API key is no user, so the check-in
        // is Pace's. A made-up id failed the insert and every report answered 500.
        userId: PACE_SYSTEM_USER_ID,
        newValue: String(metric.currentValue),
        comment: metric.note ?? input.progressUpdate ?? "Updated via Control Plane API",
        isAutomated: true,
      });

      // Log strategy event
      logStrategyEvent({
        workspaceId,
        eventType: "checkin_submitted",
        entityType: "key_result",
        entityId: metric.keyResultId,
        source: "control_plane",
        payload: { initiativeId: initiative.id, value: metric.currentValue },
      }).catch(() => {});

      krUpdates.push({
        keyResultId: metric.keyResultId,
        newValue: metric.currentValue,
      });
    }
  }

  // progressUpdate is only ever a check-in's comment, so a report with no
  // metric for a linked key result writes nothing. Say so.
  const skipped = (input.metrics?.length ?? 0) - krUpdates.length;
  return {
    initiative: {
      id: initiative.id,
      title: initiative.title,
      status: initiative.status,
    },
    krUpdates,
    message:
      (krUpdates.length > 0
        ? `Recorded ${krUpdates.length} check-in(s).`
        : "Nothing was recorded: a check-in needs a metric for a key result linked to this initiative.") +
      (skipped > 0 ? ` Skipped ${skipped} metric(s) whose key result is not linked to it.` : ""),
  };
}
