import type { ToolContext, ReadToolResult } from "../tools/types";
import {
  listActiveMappingsForWorkspace,
  getGithubInstallationByWorkspace,
} from "../../../storage";
import {
  listOpenPrs,
  searchPrs,
  listCommits,
  listInstallationRepos,
} from "../../integrations/github-app/client";
import { withGithubSearchSlot } from "../../integrations/github-app/github-concurrency";
import { mapOctokitError } from "../../integrations/body-error-guards";
import { computeVelocity, type VelocityMetrics } from "../../integrations/github-app/velocity-math";

export interface GetGithubVelocitySummaryInput {
  repos?: string[];     // "org/repo" list; omitted = all workspace-linked repos
  windowDays?: number;  // default 14, max 90
}

export interface RepoVelocityRow extends VelocityMetrics {
  repoFullName: string;
  windowDays: number;
  linkedInitiativeIds: string[];
}

export type GetGithubVelocitySummaryOutput = ReadToolResult<RepoVelocityRow[]>;

/**
 * §17.4: cap the number of distinct repos a single cross-repo query scans.
 * Bounds GitHub fan-out and keeps per-request latency / rate-limit budget sane.
 */
const MAX_REPOS_SCANNED = 15;
// Windowed merged-PR + commit fetch size. §17.6 completeness is guaranteed for
// open/stale counts (via fully-paginated listOpenPrs); merged metrics
// (prsMergedInWindow, avgPrMergeHours) are computed over at most FETCH_LIMIT
// windowed merged PRs — a known v1 approximation. >50 merges/window/repo at
// closed-beta scale is unlikely; revisit with pagination if telemetry shows it.
const FETCH_LIMIT = 50;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RATE_LIMIT_REASON = "GitHub rate limit hit — try again shortly.";

interface SearchableRepo {
  repoFullName: string;
  installationId: string;
}

/**
 * Read GitHub velocity summary for one or more repos — commit count, PR cadence,
 * merge times, open + stale PR counts over a configurable window.
 *
 * Security & correctness invariants:
 *  - §17.1 AUTH BOUNDARY: repos must be in both the active mappings AND the
 *    installation's real repo list. Fail-closed on non-rate-limit errors.
 *  - §17.6 complete-counts: openPrCount / stalePrCount come from the COMPLETE
 *    listOpenPrs set, never a capped array.
 *  - §17.7 ordering: when repos omitted, sorted by mapping updatedAt desc (NOT
 *    commit-count — that would require querying every repo).
 *  - §17.12: installation/token resolved via the mapping's installationId.
 *  - Rate-limit short-circuits the whole call.
 *  - Per-repo non-rate-limit errors → skip that repo (best-effort).
 */
export async function getGithubVelocitySummary(
  input: GetGithubVelocitySummaryInput,
  ctx: ToolContext,
): Promise<GetGithubVelocitySummaryOutput> {
  // (1) Active mappings + connected check.
  const mappings = await listActiveMappingsForWorkspace(ctx.workspaceId);
  const installation = await getGithubInstallationByWorkspace(ctx.workspaceId);
  if (!installation) {
    return {
      status: "unavailable",
      reason: "GitHub is not connected to this workspace. Connect it in Settings → Integrations.",
    };
  }

  // (2) windowDays: default 14, clamped [1, 90].
  const windowDays = Math.min(Math.max(input.windowDays ?? 14, 1), 90);

  // (3) §17.1 AUTH BOUNDARY.
  // Group active mappings by installationId, fetch listInstallationRepos once per
  // installation (cached in a Map), then intersect. Fail-closed for non-rate-limit
  // errors; rate-limit → short-circuit the whole call.
  const installationRepoSets = new Map<string, Set<string>>();
  const distinctInstallationIds = Array.from(new Set(mappings.map((m) => m.installationId)));

  for (const installationId of distinctInstallationIds) {
    try {
      const repos = await listInstallationRepos(installationId);
      installationRepoSets.set(installationId, new Set(repos.map((r) => r.full_name)));
    } catch (err) {
      const be = mapOctokitError(err);
      if (be.kind === "rate_limited") {
        return { status: "unavailable", reason: RATE_LIMIT_REASON };
      }
      // Fail-closed: non-rate-limit → treat as "no accessible repos" for this installation.
      installationRepoSets.set(installationId, new Set());
    }
  }

  // Build searchableRepos: mappings that pass the boundary. De-dupe by repoFullName;
  // keep the mapping's installationId (§17.12). Preserve original mapping order
  // (mappings is returned by DB; we'll sort below when needed).
  const seenRepos = new Set<string>();
  // Attach updatedAt for §17.7 ordering (mapping's updatedAt as Date).
  const searchableRepos: Array<SearchableRepo & { updatedAt: Date }> = [];
  for (const m of mappings) {
    const repoSet = installationRepoSets.get(m.installationId);
    if (!repoSet || !repoSet.has(m.repoFullName)) continue; // fails boundary
    if (seenRepos.has(m.repoFullName)) continue;
    seenRepos.add(m.repoFullName);
    searchableRepos.push({
      repoFullName: m.repoFullName,
      installationId: m.installationId,
      updatedAt: m.updatedAt,
    });
  }

  // (4) Choose target repos.
  let reposToScan: SearchableRepo[];
  let truncated = false;

  if (input.repos && input.repos.length > 0) {
    // Explicit list: keep only repos that pass the auth boundary (zero-leakage —
    // don't reveal which ones were dropped). Apply MAX_REPOS_SCANNED defensively.
    const searchableSet = new Set(searchableRepos.map((r) => r.repoFullName));
    const filtered = input.repos
      .filter((r) => searchableSet.has(r))
      .slice(0, MAX_REPOS_SCANNED)
      .map((r) => searchableRepos.find((sr) => sr.repoFullName === r)!);
    reposToScan = filtered;
  } else {
    // §17.7 ORDERING: sort by mapping updatedAt desc (most recently active first).
    // Do NOT order by commit count — that would require fetching every repo.
    const sorted = [...searchableRepos].sort((a, b) => {
      const aMs = a.updatedAt instanceof Date ? a.updatedAt.getTime() : new Date(a.updatedAt).getTime();
      const bMs = b.updatedAt instanceof Date ? b.updatedAt.getTime() : new Date(b.updatedAt).getTime();
      return bMs - aMs;
    });
    if (sorted.length > MAX_REPOS_SCANNED) {
      reposToScan = sorted.slice(0, MAX_REPOS_SCANNED);
      truncated = true;
    } else {
      reposToScan = sorted;
    }
  }

  // (5) windowStart ISO for now - windowDays.
  const now = new Date();
  const windowStart = new Date(now.getTime() - windowDays * MS_PER_DAY).toISOString();

  // §17.2 helper: active mappings' initiativeIds for a given repo.
  const linkedInitiativeIdsFor = (repoFullName: string): string[] =>
    mappings
      .filter((m) => m.repoFullName === repoFullName && m.status === "active")
      .map((m) => m.initiativeId);

  // (6) Per-repo fetch with rate-limit short-circuit flag. searchPrs goes through
  // withGithubSearchSlot; listOpenPrs and listCommits are REST (no slot).
  // Sequential loop (≤15 repos) for clarity — searchPrs slot still bounds concurrency.
  let rateLimited = false;
  const rows: RepoVelocityRow[] = [];

  for (const target of reposToScan) {
    if (rateLimited) break;

    try {
      // COMPOSIO_SWAP_POINT: today these are native GitHub REST/GraphQL calls via
      // Octokit. When Composio lands, replace listOpenPrs/searchPrs/listCommits
      // with Composio client calls; delete the body-error helper alongside.
      // SIGNALS_FABRIC_SWAP_POINT: when the external-signals-fabric migration
      // lands, route these through the signals-fabric adapter instead.

      // COMPLETE open-PR set — REST, no Search slot (§17.6: drives open/stale counts).
      const openPrs = await listOpenPrs(target.installationId, target.repoFullName);

      // Windowed merged PRs — GitHub Search (30/min cap) → concurrency slot.
      const mergedPrs = await withGithubSearchSlot(ctx.workspaceId, () =>
        searchPrs(target.installationId, {
          repo: target.repoFullName,
          state: "merged",
          mergedSince: windowStart,
          limit: FETCH_LIMIT,
        }),
      );

      // Windowed commits — REST, no Search slot.
      const commits = await listCommits(target.installationId, {
        repoFullName: target.repoFullName,
        since: windowStart,
        limit: FETCH_LIMIT,
      });

      // §17.6: pass COMPLETE open set + windowed merged set to computeVelocity.
      const velocityPrs = [
        ...openPrs.map((p) => ({
          createdAt: new Date(p.createdAt),
          mergedAt: p.mergedAt ? new Date(p.mergedAt) : null,
          state: p.state,
          updatedAt: new Date(p.updatedAt),
        })),
        ...mergedPrs.map((p) => ({
          createdAt: new Date(p.createdAt),
          mergedAt: p.mergedAt ? new Date(p.mergedAt) : null,
          state: p.state,
          updatedAt: new Date(p.updatedAt),
        })),
      ];
      const velocityCommits = commits.map((c) => ({ committedAt: new Date(c.committedAt) }));
      const velocity = computeVelocity(velocityPrs, velocityCommits, windowDays, now);

      rows.push({
        repoFullName: target.repoFullName,
        windowDays,
        ...velocity,
        linkedInitiativeIds: linkedInitiativeIdsFor(target.repoFullName),
      });
    } catch (err) {
      const be = mapOctokitError(err);
      if (be.kind === "rate_limited") {
        rateLimited = true;
        break;
      }
      // Other errors → skip this repo (best-effort), continue to next.
      continue;
    }
  }

  // Rate-limit short-circuits the whole call.
  if (rateLimited) {
    return { status: "unavailable", reason: RATE_LIMIT_REASON };
  }

  // (7) Return ok. Add truncation hint when the omitted-repos path capped at 15.
  const result: GetGithubVelocitySummaryOutput = { status: "ok", data: rows };
  if (truncated) {
    result.truncation = {
      returned: rows.length,
      hint: "Showing the 15 most-recently-active linked repos. Pass repos:[...] to target specific repos.",
    };
  }
  return result;
}
