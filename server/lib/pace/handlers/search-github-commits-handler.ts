import type { ToolContext, ReadToolResult } from "../tools/types";
import {
  listActiveMappingsForWorkspace,
  getGithubInstallationByWorkspace,
} from "../../../storage";
import {
  listCommits,
  listInstallationRepos,
  type GithubCommitResult,
} from "../../integrations/github-app/client";
import { mapOctokitError } from "../../integrations/body-error-guards";

export interface SearchGithubCommitsInput {
  repo: string;       // "org/repo" — REQUIRED (commits have no useful cross-repo search)
  branch?: string;    // default: the repo's default branch
  author?: string;    // GitHub username
  since?: string;     // ISO; default = 30 days ago
  limit?: number;     // default 20, max 50
}
// NOTE: there is intentionally NO `query`/message-search field (§17.8 — GET /commits has no message search).

export interface GithubCommitRow extends GithubCommitResult {
  /**
   * §17.2 + §17.9: initiative IDs of the ACTIVE mappings on `input.repo` whose
   * branchPattern matches the effective branch queried. Branch-scoping is
   * APPROXIMATE: a commit reachable from multiple branches is attributed by the
   * QUERIED branch, not its full branch membership (§17.9).
   */
  linkedInitiativeIds: string[];
}

export type SearchGithubCommitsOutput = ReadToolResult<GithubCommitRow[]>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DEFAULT_SINCE_DAYS = 30;

// Zero-leakage reason string — byte-identical for all "can't access this repo"
// failure cases (unmapped, not in installation list, not_found, missing_scope).
const NOT_FOUND_REASON =
  "Repo not linked to any initiative in this workspace, or not accessible to the GitHub App. Link it on /initiatives.";

/**
 * Branch-pattern matching logic, replicated from event-handlers.ts:104-110.
 * null pattern = matches any branch; "feature/*" = prefix glob; else literal.
 *
 * DO NOT modify event-handlers.ts — this is a deliberate local copy per spec §17.9.
 */
function matchesBranchPattern(pattern: string | null, branch: string | null): boolean {
  if (!pattern) return true;
  if (!branch) return false;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -2);
    return branch === prefix || branch.startsWith(prefix + "/");
  }
  return pattern === branch;
}

export async function searchGithubCommits(
  input: SearchGithubCommitsInput,
  ctx: ToolContext,
): Promise<SearchGithubCommitsOutput> {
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

  // (c) since default: if omitted, default to 30 days before now.
  const since = input.since ?? new Date(Date.now() - DEFAULT_SINCE_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // (d) §17.1 AUTH BOUNDARY — the load-bearing security rule.
  // A repo is accessible ONLY if it has an active mapping AND is in the
  // installation's REAL repo list (§17.12: resolve installationId via the mapping).
  //
  // Single-repo call: find all mappings for this repo, group by installationId,
  // fetch real repo lists, and verify the repo is genuinely accessible.

  // Find all active mappings for the requested repo.
  const repoMappings = mappings.filter((m) => m.repoFullName === input.repo);

  if (repoMappings.length === 0) {
    // Zero-leakage: no active mapping for this repo.
    return { status: "not_found", reason: NOT_FOUND_REASON };
  }

  // Collect distinct installationIds backing this repo.
  const installationIds = Array.from(new Set(repoMappings.map((m) => m.installationId)));

  // Find the first installationId whose real repo list includes this repo.
  let resolvedInstallationId: string | null = null;
  let resolvedDefaultBranch: string | null = null;

  for (const installationId of installationIds) {
    try {
      const repos = await listInstallationRepos(installationId);
      const match = repos.find((r) => r.full_name === input.repo);
      if (match) {
        resolvedInstallationId = installationId;
        resolvedDefaultBranch = match.default_branch;
        break;
      }
    } catch (err) {
      const be = mapOctokitError(err);
      if (be.kind === "rate_limited") {
        return { status: "unavailable", reason: "GitHub rate limit hit — try again shortly." };
      }
      // Other errors listing repos: treat this installationId as "no access", try next.
    }
  }

  if (!resolvedInstallationId) {
    // Active mapping exists but repo is not in the installation's real list — poison-resistant.
    return { status: "not_found", reason: NOT_FOUND_REASON };
  }

  // (e) Effective branch: use input.branch if provided, else the repo's default branch.
  const effectiveBranch = input.branch ?? resolvedDefaultBranch ?? undefined;

  // (f) §17.9 linkedInitiativeIds (branch-pattern aware, best-effort, computed once).
  // All commits in this call come from the same effectiveBranch, so the set is constant.
  // Branch-scoping is APPROXIMATE: a commit reachable from multiple branches is attributed
  // by the QUERIED branch, not its full branch membership (§17.9).
  const linkedInitiativeIds = mappings
    .filter(
      (m) =>
        m.repoFullName === input.repo &&
        m.status === "active" &&
        matchesBranchPattern(m.branchPattern, effectiveBranch ?? null),
    )
    .map((m) => m.initiativeId);

  // (g) Call listCommits — REST GET /commits (5000/hr core limit, NOT Search API).
  // No withGithubSearchSlot concurrency wrapper needed here (spec §17.1).
  let commits: GithubCommitResult[];
  try {
    // COMPOSIO_SWAP_POINT: today this is a native GitHub REST call via Octokit.
    // When Composio lands, replace listCommits with a Composio client call;
    // delete the body-error helper alongside.
    // SIGNALS_FABRIC_SWAP_POINT: when the external-signals-fabric migration
    // lands, route this through the signals-fabric adapter instead of listCommits.
    commits = await listCommits(resolvedInstallationId, {
      repoFullName: input.repo,
      // Use the resolved effective branch (input.branch ?? repo default) so the
      // queried branch matches the branch linkedInitiativeIds was computed for.
      branch: effectiveBranch,
      author: input.author,
      since,
      limit,
    });
  } catch (err) {
    const be = mapOctokitError(err);
    // Zero-leakage (§17.1): not_found AND missing_scope → identical not_found reason.
    if (be.kind === "not_found" || be.kind === "missing_scope") {
      return { status: "not_found", reason: NOT_FOUND_REASON };
    }
    if (be.kind === "rate_limited") {
      return { status: "unavailable", reason: "GitHub rate limit hit — try again shortly." };
    }
    if (be.kind === "token_expired") {
      return {
        status: "unavailable",
        reason: "GitHub authentication failed — reconnect GitHub App on /integrations",
      };
    }
    // other
    return { status: "unavailable", reason: be.message };
  }

  // (h) Attach linkedInitiativeIds to every commit (same set for all rows in this call).
  const data: GithubCommitRow[] = commits.map((c) => ({ ...c, linkedInitiativeIds }));

  const result: SearchGithubCommitsOutput = { status: "ok", data };

  // (i) Truncation hint when results hit the limit.
  if (data.length >= limit) {
    result.truncation = {
      returned: data.length,
      hint: `Returned ${data.length} commits (cap). Narrow with author, branch, or since to see fewer.`,
    };
  }

  return result;
}
