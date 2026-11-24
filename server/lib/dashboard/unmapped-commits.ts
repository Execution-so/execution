export interface CommitEvent {
  id: string;
  sha: string | null;
  repo: string;
  branch: string | null;
  message: string;
  authorLogin: string | null;
  authorAvatarUrl: string | null;
  commitUrl: string | null;
  createdAt: string;
}

export interface MappingEntry {
  repo: string;
  /** null = wildcard (any branch) */
  branchPattern: string | null;
}

/**
 * Returns commits whose (repo, branch) does not match any active mapping.
 * A mapping with branchPattern=null is treated as a wildcard for its repo.
 */
export function filterUnmappedCommits(
  events: CommitEvent[],
  activeMappings: MappingEntry[],
): CommitEvent[] {
  const byRepo = new Map<string, (string | null)[]>();
  for (const m of activeMappings) {
    const arr = byRepo.get(m.repo) ?? [];
    arr.push(m.branchPattern);
    byRepo.set(m.repo, arr);
  }

  return events.filter((e) => {
    const patterns = byRepo.get(e.repo);
    if (!patterns) return true;
    const mapped = patterns.some((p) => p === null || p === e.branch);
    return !mapped;
  });
}
