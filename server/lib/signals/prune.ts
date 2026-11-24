/**
 * Retention prune for `workspace_signals` (External Signals Fabric, one row
 * per ingested series per day). Mirrors the shape of the
 * dashboard_metric_snapshots retention prune (server/lib/dashboard/metric-snapshot.ts):
 * same 365-day default floor, same { deletedCount } return, same
 * scheduleDailyAtUTC cadence + DISABLE_SCHEDULED_JOBS guard registered in
 * server/index.ts.
 *
 * FK note: no table has a foreign key to workspace_signals.id. signal_kr_links
 * (shared/schema.ts) links to a signal SERIES by
 * (source, signalKey, dimensionsHash), not to an individual observation row,
 * so deleting old rows here can never orphan a link.
 */
import { lt } from "drizzle-orm";
import { db } from "../../db";
import { workspaceSignals } from "../../../shared/schema";

export async function pruneWorkspaceSignals(
  olderThanDays: number = 365
): Promise<{ deletedCount: number }> {
  const floor = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const result = await db
    .delete(workspaceSignals)
    .where(lt(workspaceSignals.observedAt, floor))
    .returning({ id: workspaceSignals.id });
  return { deletedCount: result.length };
}
