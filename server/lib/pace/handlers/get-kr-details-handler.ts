import type { ToolContext, ReadToolResult } from "../tools/types";
import {
  getPlan,
  getUser,
  getKRCheckins,
} from "../../../storage";
import { krSourceConflict, type SourceConflict } from "../../../edition-apps";
import {
  findKeyResultsByTitleInWorkspace,
  getKeyResultInWorkspace,
  getObjectiveInWorkspace,
  getKrRelationshipsInWorkspace,
  getInitiativesForKeyResultInWorkspace,
} from "../../../storage-scoped";
import { liveKrStatusWithBasis } from "../../kr/live-status";

export interface GetKrDetailsInput {
  keyResultId?: string;
  /** The user's words for a Key Result the prompt's list does not show. */
  title?: string;
}

export interface KrDetailsData {
  id: string;
  title: string;
  description: string | null;
  status: string;
  /** Why `status` is what it is, from the same rule that computed it. */
  statusBasis: string;
  currentValue: number | null;
  // null is "no baseline yet": the first check-in sets it. Never report it as 0.
  baseline: number | null;
  target: number;
  unit: string;
  measurementFrequency: string | null;
  ownerId: string | null;
  ownerName: string | null;
  objective: { id: string; title: string; planId: string; planName: string };
  recentCheckins: Array<{
    id: string;
    value: number;
    note: string | null;
    createdAt: string;
    authorId: string | null;
  }>;
  linkedInitiatives: Array<{ id: string; title: string; status: string }>;
  relationships: Array<{ kind: string; relatedKrId: string }>;
  /** F2/P8: two linked sources feed this KR different numbers; auto check-ins are paused. */
  sourceConflict?: SourceConflict;
}

export type GetKrDetailsOutput = ReadToolResult<KrDetailsData>;

/**
 * Phase 4 — get_kr_details.
 *
 * Joins the most data of any Phase 4 read tool: KR + owner + parent objective +
 * parent plan + last 5 check-ins + linked initiatives + KR relationships.
 *
 * KR has no own `workspaceId` column — gate via parent plan's workspaceId.
 * Cross-workspace KRs return `not_found` indistinguishably from missing ones
 * (zero-leakage rule — see ReadToolResult JSDoc in tools/types.ts).
 */
export async function getKrDetails(
  input: GetKrDetailsInput,
  ctx: ToolContext,
): Promise<GetKrDetailsOutput> {
  let keyResultId = input.keyResultId;
  if (!keyResultId) {
    const asked = input.title?.trim() ?? "";
    if (!asked) return { status: "not_found", reason: "Pass keyResultId, or the Key Result's title." };
    const matches = await findKeyResultsByTitleInWorkspace(asked, ctx.workspaceId);
    const exact = matches.filter((m) => m.title.trim().toLowerCase() === asked.toLowerCase());
    const picked = exact.length === 1 ? exact : matches;
    if (picked.length === 0) {
      return { status: "not_found", reason: `No Key Result in this workspace has a title with every word of "${asked}". Try fewer words before saying it does not exist.` };
    }
    if (picked.length > 1) {
      const list = picked.map((m) => `"${m.title}" (plan "${m.planName}") [KR_ID:${m.id}]`).join("; ");
      return { status: "not_found", reason: `Several Key Results match "${asked}": ${list}. Call again with the keyResultId of the one the user means, or ask which one by title.` };
    }
    keyResultId = picked[0].id;
  }

  const kr = await getKeyResultInWorkspace(keyResultId, ctx.workspaceId);
  if (!kr) return { status: "not_found", reason: `Key result ${keyResultId} not found` };

  const objective = await getObjectiveInWorkspace(kr.objectiveId, ctx.workspaceId);
  if (!objective) return { status: "not_found", reason: `Key result ${keyResultId} not found` };
  const plan = await getPlan(objective.planId);
  if (!plan) return { status: "not_found", reason: `Key result ${keyResultId} not found` };

  const [owner, allCheckins, linkedInitiativeRows, relationships, sourceConflict] = await Promise.all([
    kr.ownerId ? getUser(kr.ownerId) : Promise.resolve(null),
    getKRCheckins(kr.id, ctx.workspaceId),
    // ponytail: capped at 100 linked initiatives; raise if a Key Result ever carries more.
    getInitiativesForKeyResultInWorkspace(kr.id, ctx.workspaceId, 100),
    getKrRelationshipsInWorkspace(kr.id, ctx.workspaceId),
    krSourceConflict(ctx.workspaceId, kr.id),
  ]);

  // D5 codex finding #11: krCheckins table fields are `newValue`/`comment`/`userId`,
  // not `value`/`note`/`authorId`. getKRCheckins returns the row shape from
  // shared/schema.ts:krCheckins + `userFullName` from the join. Map storage
  // fields → output contract names here.
  const recentCheckins = allCheckins.slice(0, 5).map((c) => ({
    id: c.id,
    value: Number(c.newValue),
    note: c.comment ?? null,
    createdAt: typeof c.createdAt === "string" ? c.createdAt : c.createdAt.toISOString(),
    authorId: c.userId ?? null,
  }));

  const live = liveKrStatusWithBasis(kr, plan.timePeriodStart, plan.timePeriodEnd);

  return {
    status: "ok",
    data: {
      id: kr.id,
      title: kr.title,
      description: kr.description ?? null,
      status: live.status,
      statusBasis: live.basis,
      currentValue: kr.currentValue == null ? null : Number(kr.currentValue),
      baseline: kr.baseline == null ? null : Number(kr.baseline),
      target: Number(kr.target ?? 0),
      unit: kr.unit ?? "",
      measurementFrequency: kr.measurementFrequency ?? null,
      ownerId: kr.ownerId ?? null,
      ownerName: owner?.fullName ?? null,
      objective: {
        id: objective.id,
        title: objective.title,
        planId: plan.id,
        planName: plan.name,
      },
      recentCheckins,
      // Schema field is `relationshipType`; map → output contract `kind`.
      linkedInitiatives: linkedInitiativeRows.map((i) => ({
        id: i.id,
        title: i.title,
        status: i.status,
      })),
      relationships: relationships.map((r) => ({
        kind: r.relationshipType,
        relatedKrId: r.relatedKrId,
      })),
      ...(sourceConflict ? { sourceConflict } : {}),
    },
  };
}
