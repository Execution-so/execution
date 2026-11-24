/**
 * Per-workspace concurrency limiter for GitHub Search operations.
 *
 * GitHub's Search API has a 30 req/min cap (separate from the 5000/hr core
 * limit), and Pace's tool-loop can fire parallel tool calls. So GitHub Search
 * fan-out must be bounded per workspace (spec §17.5).
 *
 * This is a module-level semaphore keyed by workspaceId. It caps concurrent
 * GitHub Search operations to MAX_CONCURRENT_GITHUB_SEARCH per workspaceId,
 * across all in-flight calls in this process. Excess work is queued and
 * released in FIFO order as slots free up. Task 8 (list_commits / velocity)
 * reuses this same limiter.
 */

export const MAX_CONCURRENT_GITHUB_SEARCH = 5;

interface WorkspaceSlot {
  active: number;
  queue: Array<() => void>;
}

const slots = new Map<string, WorkspaceSlot>();

function getSlot(workspaceId: string): WorkspaceSlot {
  let slot = slots.get(workspaceId);
  if (!slot) {
    slot = { active: 0, queue: [] };
    slots.set(workspaceId, slot);
  }
  return slot;
}

function acquire(workspaceId: string): Promise<void> {
  const slot = getSlot(workspaceId);
  if (slot.active < MAX_CONCURRENT_GITHUB_SEARCH) {
    slot.active++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    slot.queue.push(() => {
      slot.active++;
      resolve();
    });
  });
}

function release(workspaceId: string): void {
  const slot = slots.get(workspaceId);
  if (!slot) return;
  slot.active--;
  const next = slot.queue.shift();
  if (next) {
    next();
  } else if (slot.active <= 0 && slot.queue.length === 0) {
    // No in-flight work and nothing queued — drop the entry so the Map doesn't
    // grow unbounded as workspaces come and go.
    slots.delete(workspaceId);
  }
}

/**
 * Run `fn` under a GitHub Search concurrency slot for `workspaceId`. Waits for
 * a free slot if the workspace is already at MAX_CONCURRENT_GITHUB_SEARCH
 * in-flight calls. Always releases the slot in `finally`, even if `fn` throws.
 */
export async function withGithubSearchSlot<T>(
  workspaceId: string,
  fn: () => Promise<T>,
): Promise<T> {
  await acquire(workspaceId);
  try {
    return await fn();
  } finally {
    release(workspaceId);
  }
}

/** Test-only: clear all per-workspace slots between tests. */
export function _resetGithubSearchSlotsForTests(): void {
  slots.clear();
}
