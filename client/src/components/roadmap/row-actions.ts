import { toast } from "sonner";
import type { RoadmapRow } from "@/components/roadmap/roadmap-rows";
import type { InitiativeSaveQueue } from "@/hooks/use-initiative-save-queue";
import { roadmapCopy } from "@/lib/copy/roadmap";
import type { InitiativeStatus } from "@/components/roadmap/board-columns";
import type { Initiative, KeyResultWithContext, RoadmapMovePayload } from "@/hooks/use-api";
import type { RoadmapGroupBy } from "@shared/roadmaps";

export type CreatePrefill = {
  keyResultId?: string;
  teamId?: string;
  ownerId?: string;
  status?: InitiativeStatus;
  objectiveId?: string;
  planId?: string;
};

/** What a row's "add an initiative" pre-fills, by how the roadmap is grouped. */
export function createPrefill(row: Pick<RoadmapRow, "groupBy" | "key">): CreatePrefill {
  switch (row.groupBy) {
    case "key_result": return { keyResultId: row.key };
    case "team": return { teamId: row.key };
    case "owner": return { ownerId: row.key };
    case "status": return { status: row.key as InitiativeStatus };
    case "objective": return { objectiveId: row.key };
    case "plan": return { planId: row.key };
    default: return {};
  }
}

/** Only the named objective's or plan's Key Results, else all. */
export function keyResultChoices(prefill: CreatePrefill, all: KeyResultWithContext[]): KeyResultWithContext[] {
  if (prefill.objectiveId) return all.filter((k) => k.objectiveId === prefill.objectiveId);
  if (prefill.planId) return all.filter((k) => k.planId === prefill.planId);
  return all;
}

const MOVABLE: readonly RoadmapGroupBy[] = ["key_result", "team", "owner", "status"];

export const canMoveRows = (groupBy: RoadmapGroupBy): boolean => MOVABLE.includes(groupBy);

/** The PATCH that moves an initiative from one row to another, or null when nothing moves. */
export function rowMovePayload(groupBy: RoadmapGroupBy, from: RoadmapRow, to: RoadmapRow): RoadmapMovePayload | null {
  if (!canMoveRows(groupBy) || from.key === to.key) return null;
  switch (groupBy) {
    case "key_result": return { keyResultId: to.key };
    case "team": return { teamId: to.key };
    case "owner": return { ownerId: to.key };
    default: return { status: to.key as InitiativeStatus };
  }
}

export type MoveBefore = {
  keyResultId: string;
  teamId: string;
  ownerId: string;
  status: InitiativeStatus;
  progressPercentage: number;
  startDate: string;
  endDate: string;
};

/** The old value of every field the move wrote. Progress too when the server's completed rule set it (R7). */
export function undoPayload(before: MoveBefore, p: RoadmapMovePayload): RoadmapMovePayload {
  const undo: Record<string, unknown> = {};
  for (const k of Object.keys(p) as (keyof RoadmapMovePayload)[]) {
    if (p[k] !== undefined) undo[k] = before[k];
  }
  if (p.status === "completed" && before.status !== "completed" && p.progressPercentage === undefined) {
    undo.progressPercentage = before.progressPercentage;
  }
  return undo as RoadmapMovePayload;
}

/** What the move left in every field Undo writes; the server answers 409 if the row differs by then (E7). */
export function undoExpected(undo: RoadmapMovePayload, after: Initiative & { keyResultId: string }): Partial<RoadmapMovePayload> {
  const expected: Record<string, unknown> = {};
  for (const k of Object.keys(undo) as (keyof RoadmapMovePayload)[]) {
    // The API sends progress as a string; the PATCH takes a number.
    expected[k] = k === "progressPercentage" ? Number(after[k]) : after[k];
  }
  return expected as Partial<RoadmapMovePayload>;
}

/**
 * Undo as a job in the initiative's save queue, after any panel save already
 * queued (DS7, E1). A 409 means the row changed since the move: nothing more is sent.
 */
export function sendUndo(
  queue: Pick<InitiativeSaveQueue, "enqueue">,
  initiativeId: string,
  undo: RoadmapMovePayload,
  after: Initiative & { keyResultId: string },
): Promise<void> {
  return queue.enqueue(initiativeId, { ...undo, expected: undoExpected(undo, after) }).then(
    () => {},
    (err: { status?: number }) => {
      if (err?.status === 409) toast(roadmapCopy.rowMove.notUndone);
      else toast.error(roadmapCopy.list.failed);
    },
  );
}

/** The row under a y position; a shared border belongs to the lower row. Pass only rows that are drop targets. */
export function rowKeyAtPoint(y: number, rows: { key: string; top: number; bottom: number }[]): string | null {
  return rows.find((r) => r.top <= y && y < r.bottom)?.key ?? null;
}
