import { db } from "../../db";
import { initiatives, initiativeKrLinks } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";

export interface WorkProgressInput {
  status: string;
  progressPercentage: string | null;
  weight: string;
}

/**
 * A Key Result's work progress: the weighted average of its linked
 * initiatives' progress, cancelled ones left out, rounded to a whole percent.
 * Null when nothing counts (no initiative left, or every weight 0), never 0.
 *
 * A second line beside the Key Result's value progress. It never feeds
 * progressPercentage, status, auto status or any rollup.
 */
export function computeWorkProgress(rows: WorkProgressInput[]): number | null {
  let totalWeight = 0;
  let weighted = 0;
  for (const row of rows) {
    if (row.status === "cancelled") continue;
    const weight = Number(row.weight);
    totalWeight += weight;
    weighted += weight * Number(row.progressPercentage ?? 0);
  }
  return totalWeight > 0 ? Math.round(weighted / totalWeight) : null;
}

/** Work progress for each of these Key Results, in one query. */
export async function getWorkProgressByKeyResult(
  workspaceId: string,
  keyResultIds: string[],
): Promise<Map<string, number | null>> {
  const rowsByKr = new Map<string, WorkProgressInput[]>();
  if (keyResultIds.length > 0) {
    const rows = await db
      .select({
        keyResultId: initiativeKrLinks.keyResultId,
        status: initiatives.status,
        progressPercentage: initiatives.progressPercentage,
        weight: initiatives.weight,
      })
      .from(initiativeKrLinks)
      .innerJoin(initiatives, eq(initiatives.id, initiativeKrLinks.initiativeId))
      .where(
        and(
          eq(initiatives.workspaceId, workspaceId),
          inArray(initiativeKrLinks.keyResultId, keyResultIds),
        ),
      );
    for (const { keyResultId, ...row } of rows) {
      rowsByKr.set(keyResultId, [...(rowsByKr.get(keyResultId) ?? []), row]);
    }
  }
  return new Map(keyResultIds.map((id) => [id, computeWorkProgress(rowsByKr.get(id) ?? [])]));
}
