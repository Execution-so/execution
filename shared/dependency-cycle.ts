/**
 * Pure BFS cycle-detection utility for initiative dependency graphs.
 *
 * Shared between:
 *  - server/storage.ts (server-side guard before DB insert)
 *  - client picker pre-filter (Task 5D — prevents offering options that would
 *    create a cycle before the user even submits)
 *
 * No DB, no framework, no side-effects. Safe to import in both environments.
 */

export type Edge = { fromInitiativeId: string; toInitiativeId: string };

/**
 * Returns true if adding an edge from `fromId` → `toId` would create a cycle
 * in the directed graph described by `deps`.
 *
 * Algorithm: BFS from `toId`. If we reach `fromId`, the new edge would close a
 * cycle. Also handles the self-link case (fromId === toId).
 *
 * @param deps  All existing edges in the workspace dependency graph.
 * @param fromId  The "blocks" side of the proposed new edge.
 * @param toId    The "is-blocked-by" side of the proposed new edge.
 */
export function wouldCreateCycle(
  deps: Edge[],
  fromId: string,
  toId: string
): boolean {
  if (fromId === toId) return true;

  // Build an adjacency map: fromInitiativeId → [toInitiativeId, ...]
  const blocksMap = new Map<string, string[]>();
  for (const dep of deps) {
    const list = blocksMap.get(dep.fromInitiativeId) ?? [];
    list.push(dep.toInitiativeId);
    blocksMap.set(dep.fromInitiativeId, list);
  }

  // BFS from toId. If we reach fromId, the proposed edge would close a cycle.
  const visited = new Set<string>();
  const queue: string[] = [toId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === fromId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const neighbors = blocksMap.get(current) ?? [];
    for (const n of neighbors) {
      if (!visited.has(n)) queue.push(n);
    }
  }
  return false;
}
