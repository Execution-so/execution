/**
 * The edition seam for Pace (memory, agent actions, documents, narratives), public side. Kept apart from
 * `server/edition.ts` on purpose: the tool list, the skill registry and the
 * system prompt import it, and they must not pull every paid route (and every
 * paid route's imports) into each Pace test, nor into the plan, initiative and
 * drift routes that mark narratives stale. Paid code here stays light.
 *
 * The private repo's `server/edition-pace.ts` is typed against this file; the
 * publish job ships this file as `server/edition-pace.ts`.
 */
import type { AnyPaceTool } from "./lib/pace/tools/types";
import type { MemoryLine } from "./lib/pace/memory/context";
import type { PerformCreateOkrInput } from "./lib/pace/handlers/create-okr-handler";
import type { db } from "./db";

export interface PaceMemory {
  /** note_memory and recall_memory. */
  tools: AnyPaceTool[];
  /** Newest memories the user may see, for WHAT PACE REMEMBERS. */
  recent(input: { workspaceId: string; currentUserId: string; limit?: number }): Promise<MemoryLine[]>;
}

/** Null: Pace has no saved memory. Integration knowledge still renders. */
export const paceMemory: PaceMemory | null = null;

/**
 * Pace's proposal tools (auto_checkin, Jira, Linear and ClickUp issue
 * creation, Slack sends): each makes an agent action the user approves. Null:
 * Pace answers and saves directly, and proposes nothing.
 */
export const paceAgent: { tools: AnyPaceTool[] } | null = null;

/** Workspace decision history is available with the hosted decision log. */
export const paceDecisions: { tools: AnyPaceTool[] } | null = null;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type NewKeyResult = PerformCreateOkrInput["keyResults"][number];

/** What create_okr adds to link each new Key Result to the one it contributes to. */
export interface PaceKrParents {
  /** Extra properties of each Key Result in create_okr's input schema. */
  keyResultProperties: Record<string, object>;
  /** The system prompt's lines on those properties. */
  prompt: string;
  /** The Key Results this call may link to, after the tier and workspace checks. */
  linkable(workspaceId: string, keyResults: NewKeyResult[]): Promise<Set<string>>;
  /** Inside create_okr's transaction, once the Key Result exists. Never throws. */
  link(tx: Tx, keyResultId: string, keyResult: NewKeyResult, linkable: Set<string>): Promise<void>;
}
/** Null: a plan Pace creates stands on its own. */
export const paceKrParents: PaceKrParents | null = null;
/** create_watch_rule: Pace watches a Key Result, initiative or plan between conversations. Null: no watches. */
export const paceWatches: { tools: AnyPaceTool[] } | null = null;

/** search_slack_channels. Null: this edition does not connect Slack, so Pace has no Slack skill. */
export const paceSlack: { tools: AnyPaceTool[] } | null = null;

/** get_document_insights over uploaded documents. Null: no uploads, so Pace never mentions documents. */
export const paceDocuments: { tools: AnyPaceTool[] } | null = null;

// Pace narratives (Momentum, Plan and KR detail, drift findings). Paid: they
// compute on their own and nightly. Write paths call these after responding,
// fire-and-forget, so a cached narrative is recomputed; here they do nothing.

export type NarrativeEntityType = "kr" | "objective" | "initiative" | "checkin" | "drift" | "decision" | "plan";

export async function markDashboardStale(_args: { workspaceId: string }): Promise<void> {}
export async function markTeamDashboardStale(_args: {
  workspaceId: string;
  teamId: string;
  affectedUserIds: string[];
}): Promise<void> {}
export async function markPlanNarrativeStaleForEntities(
  _entityType: NarrativeEntityType,
  _entityId: string,
  _workspaceId: string,
): Promise<void> {}
export async function markKrNarrativeStaleForEntities(
  _entityType: "kr" | "checkin" | "initiative",
  _entityId: string,
  _workspaceId: string,
): Promise<void> {}
export async function markDriftNarrativeStaleAfterStatusChange(_workspaceId: string, _findingId: string): Promise<void> {}
export async function deletePlanNarrative(_workspaceId: string, _planId: string): Promise<void> {}
export async function deleteTeamNarratives(_workspaceId: string, _teamId: string): Promise<void> {}

// Drift Radar hooks on free write paths. Paid: Drift Radar. Fire-and-forget,
// so a failure never fails the write.

/** An initiative or KR link changed: recompute drift now instead of on the next monitoring pass. */
export async function recomputeDrift(_workspaceId: string): Promise<void> {}
/** A user chat message was saved: queue it for Focus Drift tagging. */
export async function tagMessageForFocusDrift(_messageId: string): Promise<void> {}
