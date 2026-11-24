import { getInitiativeInWorkspace, getKeyResultInWorkspace } from "../../../storage-scoped";
import type { ToolContext, ReadToolResult } from "../tools/types";

/**
 * Returns a `not_found` sentinel if the entity is missing or doesn't belong
 * to the caller's workspace. Returns null when the entity is owned by the
 * workspace and safe to use.
 *
 * Centralizes the zero-leakage rule applied by every Phase 4 read tool:
 * cross-workspace IDs are indistinguishable from missing IDs from Pace's
 * perspective (no `forbidden` status — see `ReadToolResult` JSDoc).
 *
 * Usage:
 *   const plan = await getPlan(input.planId);
 *   const guard = assertWorkspaceOwned(plan, input.planId, ctx, "Plan");
 *   if (guard) return guard;
 *   // …safe to use `plan` from here.
 */
export function assertWorkspaceOwned<T extends { workspaceId: string }>(
  entity: T | null | undefined,
  id: string,
  ctx: ToolContext,
  kindLabel: string,
): ReadToolResult<never> | null {
  if (!entity || entity.workspaceId !== ctx.workspaceId) {
    return { status: "not_found", reason: `${kindLabel} ${id} not found` };
  }
  return null;
}

export type NotFoundSentinel = { status: "not_found"; reason: string };

/**
 * Proposal tools take a linked initiative or Key Result id from the model.
 * Check each against the caller's workspace before an agent_actions row is
 * stored: a foreign id answers exactly like a missing one.
 */
export async function checkProposalLinks(
  links: { initiativeId?: string | null; keyResultId?: string | null },
  ctx: ToolContext,
): Promise<NotFoundSentinel | null> {
  if (links.initiativeId && !(await getInitiativeInWorkspace(links.initiativeId, ctx.workspaceId))) {
    return { status: "not_found", reason: `Initiative ${links.initiativeId} not found` };
  }
  if (links.keyResultId && !(await getKeyResultInWorkspace(links.keyResultId, ctx.workspaceId))) {
    return { status: "not_found", reason: `Key Result ${links.keyResultId} not found` };
  }
  return null;
}
