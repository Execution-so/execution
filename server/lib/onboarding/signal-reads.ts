// server/lib/onboarding/signal-reads.ts
//
// Bounded, concurrent, fail-isolated item-level reads for the cold-start signal
// engine. Heavier than reading-sampler (item-level, ~3-5 calls/source) but the
// SAME discipline: per-source timeout + whole-run cap, per-source try/catch,
// workspace-scoped creds, nothing leaves the workspace, NO db.transaction.
// Reads fan out CONCURRENTLY (Promise.allSettled) so the whole-run cap holds.

export interface IssueItem {
  id: string;
  assignee: string | null;     // null = unowned (unownedWork detector)
  state: string;               // open/started/etc. — "in-flight" filter is per-source
  closedOrMerged: boolean;     // staleHighActivity closure signal
  updatedAt: string;           // ISO; staleHighActivity window
  projectId: string | null;    // grouping for staleHighActivity
  projectName?: string | null; // the name the weekly insight shows (repository, project)
}
export interface ScalarMetric {
  key: string;
  value: number;
  unit: string;
  // Provenance for goalPace source selection (Task 6). Deterministic recipes
  // stamp origin:"deterministic" priority:100; the agentic resolver stamps
  // origin:"agentic" priority:50. Absent (legacy/unstamped) is treated as
  // deterministic/100 by goalPace.
  origin?: "deterministic" | "agentic";
  priority?: number;
} // goalPace
export interface SourceRead {
  source: string;
  read: "ok" | "partial" | "failed";
  issues?: IssueItem[];
  metrics?: ScalarMetric[];
  /**
   * false = this source's closed items were not read in full (that read failed
   * or hit its cap), so staleHighActivity leaves it out: it cannot back a
   * "0 closed" claim. Absent = the source lists closed items with the rest.
   */
  closedItemsRead?: boolean;
}
export interface WorkspaceReadBundle {
  sources: Record<string, SourceRead>;
  now: Date;
}
export type SourceReader = () => Promise<SourceRead>;

const DEFAULT_PER_SOURCE_MS = 20_000;
const DEFAULT_WHOLE_RUN_MS = 80_000;

function withTimeout(p: Promise<SourceRead>, ms: number): Promise<SourceRead | null> {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, ms);
    p.then((v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } })
     .catch(() => { if (!done) { done = true; clearTimeout(t); resolve(null); } });
  });
}

export async function runSourceReads(
  readers: SourceReader[],
  opts: { now: Date; wholeRunMs?: number; perSourceMs?: number },
): Promise<WorkspaceReadBundle> {
  const perSourceMs = opts.perSourceMs ?? DEFAULT_PER_SOURCE_MS;
  const deadline = Date.now() + (opts.wholeRunMs ?? DEFAULT_WHOLE_RUN_MS);
  const results = await Promise.allSettled(
    readers.map((r) => withTimeout(r(), Math.min(perSourceMs, Math.max(0, deadline - Date.now())))),
  );
  const sources: Record<string, SourceRead> = {};
  results.forEach((res, i) => {
    if (res.status === "fulfilled" && res.value) {
      sources[res.value.source] = res.value;
    } else {
      // We do not know the source name on failure/timeout, so callers MUST label
      // readers via `.sourceName` (A2/A3 readers always do). Fallback to index.
      const name = (readers[i] as any).sourceName ?? `unknown_${i}`;
      sources[name] = { source: name, read: "failed" };
    }
  });
  return { sources, now: opts.now };
}
