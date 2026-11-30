import type { ToolContext, ReadToolResult } from "../tools/types";
import { matchRoutePattern, extractKrIdFromSearch, type FocusKind } from "../route-patterns";
import { getPlan, getInitiative, getStrategyRoom } from "../../../storage";
import { getRoadmapInWorkspace } from "../../roadmaps/storage";
import { getKeyResultInWorkspace, getObjectiveInWorkspace } from "../../../storage-scoped";
import { assertWorkspaceOwned } from "./workspace-ownership";

export type CurrentFocusInput = Record<string, never>;

export type CurrentFocusOutput = ReadToolResult<{
  kind: FocusKind | "kr" | "none";
  id: string | null;
  name: string | null;
  /** Set for a roadmap focus only. */
  roadmap?: { viewType: string; groupBy: string };
  workspaceScope: { workspaceId: string };
}>;

/**
 * Resolve the user's current URL (sent via ToolContext.pageContext.pathname) to
 * a workspace-scoped entity ID + display name.
 *
 * Zero-leakage rule: when the entity exists but lives in a different workspace,
 * we return `not_found` (NOT `forbidden`) — Pace gets the same response shape
 * as a non-existent ID, so the user can never learn that an ID exists in
 * another workspace by phrasing.
 *
 * Cross-plan KR leak guard (D5 from plan-eng-review 2026-05-15): when the URL
 * is `/plans/<plan>?kr=<kr>`, the resolver verifies the KR belongs to THIS
 * plan (KR -> Objective -> Plan chain). Without this, a crafted URL like
 * `/plans/<my-plan>?kr=<other-workspace-kr-id>` would leak the foreign KR's
 * title back to Pace.
 */
export async function resolveCurrentFocus(
  _input: CurrentFocusInput,
  ctx: ToolContext,
): Promise<CurrentFocusOutput> {
  const pathname = ctx.pageContext?.pathname;
  const noneResult = (): CurrentFocusOutput => ({
    status: "ok",
    data: { kind: "none", id: null, name: null, workspaceScope: { workspaceId: ctx.workspaceId } },
  });

  if (!pathname) return noneResult();

  const match = matchRoutePattern(pathname);
  if (!match) return noneResult();

  if (match.kind === "plan") {
    const plan = await getPlan(match.id);
    const planGuard = assertWorkspaceOwned(plan, match.id, ctx, "Plan");
    if (planGuard) return planGuard;

    const krId = extractKrIdFromSearch(pathname);
    if (krId) {
      const kr = await getKeyResultInWorkspace(krId, ctx.workspaceId);
      if (!kr) {
        return { status: "not_found", reason: `Key result ${krId} not found` };
      }
      // D5 (codex finding #1): verify the KR belongs to THIS plan, not just to ANY
      // entity. Without this check, /plans/<your-plan>?kr=<other-workspace-kr-id>
      // would leak the foreign KR's title back to Pace.
      const krObjective = await getObjectiveInWorkspace(kr.objectiveId, ctx.workspaceId);
      if (!krObjective || krObjective.planId !== plan!.id) {
        return { status: "not_found", reason: `Key result ${krId} not found` };
      }
      return {
        status: "ok",
        data: { kind: "kr", id: kr.id, name: kr.title, workspaceScope: { workspaceId: ctx.workspaceId } },
      };
    }

    return {
      status: "ok",
      data: { kind: "plan", id: plan!.id, name: plan!.name, workspaceScope: { workspaceId: ctx.workspaceId } },
    };
  }

  if (match.kind === "initiative") {
    const initiative = await getInitiative(match.id);
    const initGuard = assertWorkspaceOwned(initiative, match.id, ctx, "Initiative");
    if (initGuard) return initGuard;
    return {
      status: "ok",
      data: { kind: "initiative", id: initiative!.id, name: initiative!.title, workspaceScope: { workspaceId: ctx.workspaceId } },
    };
  }

  if (match.kind === "room") {
    const room = await getStrategyRoom(match.id);
    const roomGuard = assertWorkspaceOwned(room, match.id, ctx, "Strategy room");
    if (roomGuard) return roomGuard;
    return {
      status: "ok",
      data: { kind: "room", id: room!.id, name: room!.title, workspaceScope: { workspaceId: ctx.workspaceId } },
    };
  }

  if (match.kind === "roadmap") {
    const roadmap = await getRoadmapInWorkspace(match.id, ctx.workspaceId);
    if (!roadmap) return { status: "not_found", reason: `Roadmap ${match.id} not found` };
    return {
      status: "ok",
      data: {
        kind: "roadmap",
        id: roadmap.id,
        name: roadmap.name,
        roadmap: { viewType: roadmap.viewType, groupBy: roadmap.config.groupBy },
        workspaceScope: { workspaceId: ctx.workspaceId },
      },
    };
  }

  return noneResult();
}
