import type { ToolContext, ReadToolResult } from "../tools/types";
import {
  listActiveMappingsForWorkspace,
  getGithubInstallationByWorkspace,
} from "../../../storage";
import {
  searchPrs,
  listInstallationRepos,
  type GithubPrResult,
} from "../../integrations/github-app/client";
import { withGithubSearchSlot } from "../../integrations/github-app/github-concurrency";
import { mapOctokitError, IntegrationBodyError } from "../../integrations/body-error-guards";

export interface SearchGithubPrsInput {
  repo?: string; // "org/repo"; omitted = search all active-mapped repos in this workspace
  state?: "open" | "closed" | "merged" | "all"; // default "open"
  author?: string; // GitHub username
  mergedSince?: string; // ISO date — for "what shipped since X"; use with state="merged" (§17.3)
  query?: string; // free-text across title+body
  limit?: number; // default 20, max 50
}

export interface GithubPrRow extends GithubPrResult {
  /**
   * §17.2: initiative IDs of the ACTIVE mappings whose repoFullName matches this
   * PR's repo. Active-only — never proposed/rejected (mappings is already
   * active-only). Empty array is possible if a PR's repo somehow has no active
   * mapping (shouldn't happen given the auth boundary, but kept defensive).
   */
  linkedInitiativeIds: string[];
}

export type SearchGithubPrsOutput = ReadToolResult<GithubPrRow[]>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
/**
 * §17.4: cap the number of distinct repos a single cross-repo search scans.
 * Bounds GitHub Search fan-out (each repo = one Search request) and keeps the
 * per-request latency / rate-limit budget sane. If more repos pass the auth
 * boundary, we scan the first MAX_REPOS_SCANNED and tell the user to narrow.
 */
const MAX_REPOS_SCANNED = 15;

interface SearchableRepo {
  repoFullName: string;
  installationId: string;
}

export async function searchGithubPrs(
  input: SearchGithubPrsInput,
  ctx: ToolContext,
): Promise<SearchGithubPrsOutput> {
  // (a) Active mappings for this workspace.
  const mappings = await listActiveMappingsForWorkspace(ctx.workspaceId);

  // (b) Connected check — is GitHub connected to this workspace at all?
  const installation = await getGithubInstallationByWorkspace(ctx.workspaceId);
  if (!installation) {
    return {
      status: "unavailable",
      reason: "GitHub is not connected to this workspace. Connect it in Settings → Integrations.",
    };
  }

  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  // (c) §17.1 AUTH BOUNDARY — the load-bearing security rule.
  // The mappings table is NOT a trustworthy allowlist on its own: POST /mappings
  // inserts an arbitrary repoFullName without verifying the installation can
  // actually access it (poisonable). A repo is searchable ONLY if it has an
  // active mapping AND is in the installation's REAL repo list.
  //
  // (d) §17.12: always pick the installation/token via the MAPPING's
  // installationId — never a workspace-wide first-row lookup.
  //
  // Group active mappings by installationId, fetch the real repo set per
  // installation ONCE, and cache it for this request.
  const installationRepoSets = new Map<string, Set<string>>();
  const distinctInstallationIds = Array.from(new Set(mappings.map((m) => m.installationId)));

  for (const installationId of distinctInstallationIds) {
    try {
      const repos = await listInstallationRepos(installationId);
      installationRepoSets.set(installationId, new Set(repos.map((r) => r.full_name)));
    } catch (err) {
      // If we can't list an installation's repos, treat it as "no accessible
      // repos" for the boundary (rate-limit short-circuits the whole call).
      const be = mapOctokitError(err);
      if (be.kind === "rate_limited") {
        return { status: "unavailable", reason: "GitHub rate limit hit — try again shortly." };
      }
      installationRepoSets.set(installationId, new Set());
    }
  }

  // Build searchableRepos: mappings that pass the boundary (active mapping AND
  // in the installation's real repo set). De-dupe by repoFullName (a repo could
  // be mapped to multiple initiatives — one search per repo is enough).
  const seenRepos = new Set<string>();
  const searchableRepos: SearchableRepo[] = [];
  for (const m of mappings) {
    const repoSet = installationRepoSets.get(m.installationId);
    if (!repoSet || !repoSet.has(m.repoFullName)) continue; // fails the boundary
    if (seenRepos.has(m.repoFullName)) continue;
    seenRepos.add(m.repoFullName);
    searchableRepos.push({ repoFullName: m.repoFullName, installationId: m.installationId });
  }

  // §17.2 helper: active mappings' initiativeIds for a given repo. `mappings`
  // is already active-only (listActiveMappingsForWorkspace), but the explicit
  // status guard keeps this correct if that query is ever broadened.
  const linkedInitiativeIdsFor = (repoFullName: string): string[] =>
    mappings
      .filter((m) => m.repoFullName === repoFullName && m.status === "active")
      .map((m) => m.initiativeId);

  // (e) Single-repo path: input.repo must be in searchableRepos.
  let reposToScan: SearchableRepo[];
  let reposCapped = false;
  if (input.repo) {
    const match = searchableRepos.find((r) => r.repoFullName === input.repo);
    if (!match) {
      // Zero-leakage: do NOT reveal which of the two conditions failed.
      return {
        status: "not_found",
        reason:
          "Repo not linked to any initiative in this workspace, or not accessible to the GitHub App. Link it on /initiatives.",
      };
    }
    reposToScan = [match];
  } else {
    // (f) Cross-repo path (§17.4): scan all searchable repos, capped at
    // MAX_REPOS_SCANNED. Concurrency is bounded per repo below.
    if (searchableRepos.length > MAX_REPOS_SCANNED) {
      reposToScan = searchableRepos.slice(0, MAX_REPOS_SCANNED);
      reposCapped = true;
    } else {
      reposToScan = searchableRepos;
    }
  }

  const singleRepo = !!input.repo;
  const allPrs: GithubPrRow[] = [];
  let lastError: IntegrationBodyError | null = null;
  let anyRepoSucceeded = false;

  // (g) Per-repo searchPrs, wrapped in the per-workspace concurrency slot.
  // A shared rateLimited flag lets repos still queued behind the concurrency
  // semaphore bail before firing another GitHub Search call once any repo trips
  // the 30 req/min Search cap (§17.5 short-circuit — bounds wasted quota to the
  // ≤5 already in-flight when the limit is first seen).
  let rateLimited = false;
  const results = await Promise.all(
    reposToScan.map((target) =>
      // COMPOSIO_SWAP_POINT: today this is a native GitHub GraphQL search call.
      // When Composio lands, replace searchPrs with a Composio client call;
      // delete the body-error helper alongside.
      // SIGNALS_FABRIC_SWAP_POINT: when the external-signals-fabric migration
      // lands, route this through the signals-fabric adapter instead of searchPrs.
      withGithubSearchSlot(ctx.workspaceId, async () => {
        // Short-circuit: a prior repo already hit the rate limit — don't fire
        // another Search request (queued repos land here once a slot frees).
        if (rateLimited) {
          return { ok: false as const, repoFullName: target.repoFullName, error: null };
        }
        try {
          const prs = await searchPrs(target.installationId, {
            repo: target.repoFullName,
            state: input.state ?? "open",
            author: input.author,
            mergedSince: input.mergedSince,
            query: input.query,
            limit,
          });
          return { ok: true as const, repoFullName: target.repoFullName, prs };
        } catch (err) {
          const be = mapOctokitError(err);
          if (be.kind === "rate_limited") rateLimited = true;
          return { ok: false as const, repoFullName: target.repoFullName, error: be };
        }
      }),
    ),
  );

  // (j) Rate-limit short-circuits the whole call regardless of path (§17.5).
  if (rateLimited) {
    return { status: "unavailable", reason: "GitHub rate limit hit — try again shortly." };
  }

  for (const r of results) {
    if (r.ok) {
      anyRepoSucceeded = true;
      for (const pr of r.prs) {
        // §17.2: linkedInitiativeIds from ACTIVE mappings on the PR's repo.
        allPrs.push({ ...pr, linkedInitiativeIds: linkedInitiativeIdsFor(pr.repo) });
      }
    } else if (r.error) {
      lastError = r.error;
    }
    // r.error === null → a repo skipped after a rate-limit; already handled by
    // the short-circuit above, so nothing to record here.
  }

  // (j) Error handling for failures that didn't short-circuit.
  if (singleRepo && lastError && !anyRepoSucceeded) {
    // Zero-leakage (§17.1): a repo-specific "can't access" — whether not_found
    // OR missing_scope — must look identical to an unmapped repo. token_expired
    // and other are integration-wide states, surfaced as unavailable.
    if (lastError.kind === "not_found" || lastError.kind === "missing_scope") {
      return {
        status: "not_found",
        reason:
          "Repo not linked to any initiative in this workspace, or not accessible to the GitHub App. Link it on /initiatives.",
      };
    }
    return { status: "unavailable", reason: lastError.message };
  }
  if (!singleRepo && lastError && !anyRepoSucceeded) {
    // Cross-repo: every repo failed → surface the last error.
    return { status: "unavailable", reason: lastError.message };
  }

  // (i) Aggregate: sort by updatedAt desc, then apply the overall limit.
  allPrs.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const data = allPrs.slice(0, limit);

  const result: SearchGithubPrsOutput = { status: "ok", data };
  if (data.length >= limit || reposCapped) {
    const hint = reposCapped
      ? `Scanned the first ${MAX_REPOS_SCANNED} linked repos (more exist). Narrow with the repo parameter to search a specific repo.`
      : `Returned ${data.length} PRs (cap). Narrow with repo, author, state, or mergedSince to see fewer.`;
    result.truncation = { returned: data.length, hint };
  }
  return result;
}
