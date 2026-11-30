import type { RemovedFilterIds, RoadmapConfig } from "@shared/roadmaps";
import {
  buildRoadmapRows as buildSharedRows,
  type RoadmapRow as SharedRow,
  type RoadmapRowsContext as SharedContext,
} from "@shared/roadmap-rows";
import type { RoadmapSwimLane } from "@/hooks/use-api";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { roadmapCopy } from "@/lib/copy/roadmap";

export { withoutRemovedId } from "@shared/roadmap-rows";

type Initiative = RoadmapSwimLane["initiatives"][number];

export type RoadmapRow = SharedRow<Initiative, RoadmapSwimLane>;
export type RoadmapRowsContext = Omit<SharedContext, "labels">;

export function buildRoadmapRows(
  lanes: RoadmapSwimLane[],
  config: RoadmapConfig,
  ctx: RoadmapRowsContext,
  removed: RemovedFilterIds,
): { rows: RoadmapRow[]; visibleCount: number } {
  const labels = { ...roadmapCopy.rows, status: STATUS_LABELS };
  return buildSharedRows(lanes, config, { ...ctx, labels }, removed);
}
