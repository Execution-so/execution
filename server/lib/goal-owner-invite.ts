/**
 * The goal owner invite: an invitation that names Key Results. The person who
 * joins by it becomes their owner.
 * Spec: docs/superpowers/specs/2026-11-11-the-bridge.md
 */
import type { UserInvitation } from "@shared/schema";
import { getKeyResultInWorkspace, updateKeyResultInWorkspace } from "../storage-scoped";

type Owned = NonNullable<UserInvitation["ownedKeyResults"]>;

/**
 * The named Key Results as an invitation keeps them (each with its owner
 * today) and their titles, in the order given. Null when any is not this
 * workspace's, so a caller cannot learn which of its ids exist somewhere else.
 */
export async function nameKeyResults(
  workspaceId: string,
  keyResultIds: string[],
): Promise<{ owned: Owned; titles: string[] } | null> {
  const ids = Array.from(new Set(keyResultIds));
  const found = await Promise.all(ids.map((id) => getKeyResultInWorkspace(id, workspaceId)));
  const owned: Owned = [];
  const titles: string[] = [];
  for (const kr of found) {
    if (!kr) return null;
    owned.push({ keyResultId: kr.id, ownerId: kr.ownerId });
    titles.push(kr.title);
  }
  return { owned, titles };
}

/** What a second invite to the same address adds to the first: the newer entry wins for a Key Result named twice. */
export function mergeOwned(earlier: Owned | null, later: Owned): Owned | null {
  const merged = [...(earlier ?? []).filter((was) => !later.some((now) => now.keyResultId === was.keyResultId)), ...later];
  return merged.length > 0 ? merged : null;
}

/**
 * Titles of the invitation's Key Results that joining would hand over: still
 * in its workspace, and still with the owner they had when it was sent. The
 * invitation page says "they become yours when you join", so it names no other.
 */
export async function invitedKeyResultTitles(
  invitation: Pick<UserInvitation, "workspaceId" | "ownedKeyResults">,
): Promise<string[]> {
  const found = await Promise.all(
    (invitation.ownedKeyResults ?? []).map(async ({ keyResultId, ownerId }) => {
      const kr = await getKeyResultInWorkspace(keyResultId, invitation.workspaceId);
      return kr && kr.ownerId === ownerId ? [kr.title] : [];
    }),
  );
  return found.flat();
}

/**
 * Hand the invitation's Key Results to the person who just joined. One whose
 * owner changed after the invite was sent, or that was deleted, is left
 * alone. Never throws: a join must not fail over this. Returns how many
 * changed hands.
 */
export async function claimInvitedKeyResults(
  invitation: Pick<UserInvitation, "id" | "workspaceId" | "ownedKeyResults">,
  userId: string,
): Promise<number> {
  let claimed = 0;
  for (const { keyResultId, ownerId } of invitation.ownedKeyResults ?? []) {
    try {
      const kr = await getKeyResultInWorkspace(keyResultId, invitation.workspaceId);
      if (!kr || kr.ownerId !== ownerId) continue;
      if (await updateKeyResultInWorkspace(keyResultId, invitation.workspaceId, { ownerId: userId })) claimed++;
    } catch (err) {
      console.error(`[goal-owner-invite] could not hand over ${keyResultId} for invitation ${invitation.id}:`, err);
    }
  }
  return claimed;
}
