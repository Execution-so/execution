import type { ToolContext, ReadToolResult } from "../tools/types";
import {
  getInitiative,
  getMappingsForInitiative,
  getGithubInstallationByWorkspace,
} from "../../../storage";
import {
  listOpenPrs,
  searchPrs,
  listCommits,
  listInstallationRepos,
  type GithubOpenPr,
  type GithubPrResult,
  type GithubCommitResult,
} from "../../integrations/github-app/client";
import { withGithubSearchSlot } from "../../integrations/github-app/github-concurrency";
import { mapOctokitError } from "../../integrations/body-error-guards";
import { computeVelocity, type VelocityMetrics } from "../../integrations/github-app/velocity-math";
import { assertWorkspaceOwned } from "./workspace-ownership";
// Reuse the Task 5/6 row types so display shapes stay in sync across the
// four GitHub read tools (§6).
import type { GithubPrRow } from "./search-github-prs-handler";
import type { GithubCommitRow } from "./search-github-commits-handler";

export interface GetInitiativeGithubActivityInput {
  initiativeId: string;
  windowDays?: number; // default 14
}

/**
 * A linked repo as surfaced to Pace. `proposed` mappings are LIST-ONLY (§15 Q2):
 * shown as unconfirmed candidates but never activity-fetched. `rejected` mappings
 * are excluded entirely upstream and never reach this shape.
 */
export interface LinkedRepoRow {
  repoFullName: string;
  branchPattern: string | null;
  mappingSource: "manual" | "ai_inferred";
  confidence: number | null;
  status: "active" | "proposed";
}

export interface InitiativeGithubActivityData {
  initiativeId: string;
  initiativeTitle: string;
  /** Active + proposed mappings (rejected excluded). proposed are list-only. */
  linkedRepos: LinkedRepoRow[];
  /** Display-capped (~10) merged-PR rows; shape = search_github_prs rows. */
  recentPrs: GithubPrRow[];
  /** Display-capped (~10) commit rows; shape = search_github_commits rows. */
  recentCommits: GithubCommitRow[];
  velocity: VelocityMetrics;
}

export type GetInitiativeGithubActivityOutput = ReadToolResult<InitiativeGithubActivityData>;

const DEFAULT_WINDOW_DAYS = 14;
const DISPLAY_CAP = 10;
/** Per-repo windowed Search / commit fetch size — distinct from the display cap. */
const FETCH_LIMIT = 50;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const RATE_LIMIT_REASON = "GitHub rate limit hit — try again shortly.";

interface AccessibleRepo {
  repoFullName: string;
  installationId: string;
}

/**
 * Read full GitHub activity for one initiative: linked repos, recent merged PRs +
 * commits, and velocity metrics.
 *
 * Security & correctness invariants:
 *  - Zero-leakage initiative guard (§17.1): cross-workspace / missing → not_found.
 *  - §15 Q2 mapping status: `rejected` excluded entirely; `proposed` listed but
 *    NEVER activity-fetched; only `active` mappings are fetched.
 *  - §17.1 auth boundary: an active mapping is only fetched if its repo is in the
 *    installation's REAL repo set (mappings table is poisonable). Inaccessible
 *    active mappings still appear in linkedRepos (they're the user's own), but no
 *    activity is fetched for them.
 *  - §17.6 complete-counts: velocity open/stale counts come from the COMPLETE
 *    listOpenPrs set (not the display-capped recentPrs array).
 *  - §17.12: installation/token resolved via the MAPPING's installationId.
 *  - No-mapping initiative → ok with empty arrays + zeroed velocity (NOT
 *    not_found), so Pace can suggest linking a repo rather than fabricating (§5.3).
 */
export async function getInitiativeGithubActivity(
  input: GetInitiativeGithubActivityInput,
  ctx: ToolContext,
): Promise<GetInitiativeGithubActivityOutput> {
  // (1) Zero-leakage initiative guard — cross-workspace / missing → not_found.
  const initiative = await getInitiative(input.initiativeId);
  const guard = assertWorkspaceOwned(initiative, input.initiativeId, ctx, "Initiative");
  if (guard) return guard;
  // After the guard, `initiative` is this workspace's.

  // (1b) Connected-check — consistent with the other three GitHub read tools.
  // Distinguishes "GitHub App not connected" (unavailable + reconnect hint) from
  // "connected but this initiative has no linked repo" (ok + empty, handled at
  // step 4). Without this, a disconnected app would surface as an idle initiative.
  const installation = await getGithubInstallationByWorkspace(ctx.workspaceId);
  if (!installation) {
    return {
      status: "unavailable",
      reason: "GitHub is not connected to this workspace. Connect it in Settings → Integrations.",
    };
  }

  const windowDays = Math.min(Math.max(input.windowDays ?? DEFAULT_WINDOW_DAYS, 1), 90);

  // (2) All mappings (any status). Split into active / proposed; exclude rejected.
  const allMappings = await getMappingsForInitiative(input.initiativeId);
  const activeMappings = allMappings.filter((m) => m.status === "active");
  const proposedMappings = allMappings.filter((m) => m.status === "proposed");

  // (3) linkedRepos = active + proposed (rejected excluded). proposed are
  // list-only (§15 Q2) — flagged as unconfirmed, never activity-fetched.
  const linkedRepos: LinkedRepoRow[] = [...activeMappings, ...proposedMappings].map((m) => ({
    repoFullName: m.repoFullName,
    branchPattern: m.branchPattern ?? null,
    mappingSource: m.mappingSource as "manual" | "ai_inferred",
    confidence: m.confidence != null ? Number(m.confidence) : null,
    status: m.status as "active" | "proposed",
  }));

  const zeroVelocity: VelocityMetrics = {
    commitsInWindow: 0,
    prsOpenedInWindow: 0,
    prsMergedInWindow: 0,
    avgPrMergeHours: null,
    openPrCount: 0,
    stalePrCount: 0,
  };

  // §17.2 helper: ACTIVE mappings' initiativeIds for a repo (active-only — never
  // proposed/rejected). For this single-initiative tool the set is [initiativeId]
  // when the repo is actively mapped to it, but kept general/defensive.
  const linkedInitiativeIdsFor = (repoFullName: string): string[] =>
    activeMappings
      .filter((m) => m.repoFullName === repoFullName && m.status === "active")
      .map((m) => m.initiativeId);

  // (4) No active AND no proposed mappings → ok with empty arrays + zeroed
  // velocity (NOT not_found): Pace needs to know the initiative has no linked
  // repo so it can suggest linking one (§5.3).
  if (activeMappings.length === 0 && proposedMappings.length === 0) {
    return {
      status: "ok",
      data: {
        initiativeId: input.initiativeId,
        initiativeTitle: initiative!.title,
        linkedRepos: [],
        recentPrs: [],
        recentCommits: [],
        velocity: zeroVelocity,
      },
    };
  }

  // (5) §17.1 AUTH BOUNDARY for the ACTIVE repos. The mappings table is NOT a
  // trustworthy allowlist on its own (POST /mappings inserts an arbitrary
  // repoFullName without verifying the installation can access it). Group active
  // mappings by installationId, fetch the real repo set per installation ONCE
  // (cache in a Map), and an active repo is "accessible" iff its repoFullName is
  // in that installation's real set. Inaccessible active mappings still appear in
  // linkedRepos (already done above) but get no activity fetch.
  const installationRepoSets = new Map<string, Set<string>>();
  const distinctInstallationIds = Array.from(
    new Set(activeMappings.map((m) => m.installationId)),
  );

  for (const installationId of distinctInstallationIds) {
    try {
      const repos = await listInstallationRepos(installationId);
      installationRepoSets.set(installationId, new Set(repos.map((r) => r.full_name)));
    } catch (err) {
      const be = mapOctokitError(err);
      if (be.kind === "rate_limited") {
        // Rate-limit short-circuits the whole call (same as Task 5).
        return { status: "unavailable", reason: RATE_LIMIT_REASON };
      }
      // Fail-closed: a non-rate-limit failure listing an installation's repos
      // means "no accessible repos" for the boundary — its mappings won't be
      // activity-fetched (but still appear in linkedRepos).
      installationRepoSets.set(installationId, new Set());
    }
  }

  // Build the set of accessible active repos (passes the boundary). De-dupe by
  // repoFullName (one repo may be mapped to multiple initiatives / installations
  // — one fetch per repo is enough). §17.12: keep the mapping's installationId.
  const seenRepos = new Set<string>();
  const accessibleRepos: AccessibleRepo[] = [];
  for (const m of activeMappings) {
    const repoSet = installationRepoSets.get(m.installationId);
    if (!repoSet || !repoSet.has(m.repoFullName)) continue; // fails the boundary
    if (seenRepos.has(m.repoFullName)) continue;
    seenRepos.add(m.repoFullName);
    accessibleRepos.push({ repoFullName: m.repoFullName, installationId: m.installationId });
  }

  // (6) windowStart ISO for now - windowDays.
  const now = new Date();
  const windowStart = new Date(now.getTime() - windowDays * MS_PER_DAY).toISOString();

  // (7) Per accessible active repo, fetch the COMPLETE open-PR set (REST),
  // windowed merged PRs (Search → slot), and windowed commits (REST). Per-repo
  // try/catch: rate_limited short-circuits the whole call; any other error skips
  // that repo (best-effort) and continues. Accumulate across repos.
  const allOpenPrs: GithubOpenPr[] = [];
  const allMergedPrs: GithubPrResult[] = [];
  const allCommits: GithubCommitResult[] = [];

  for (const repo of accessibleRepos) {
    try {
      // COMPOSIO_SWAP_POINT: today these are native GitHub REST/GraphQL calls via
      // Octokit. When Composio lands, replace listOpenPrs/searchPrs/listCommits
      // with Composio client calls; delete the body-error helper alongside.
      // SIGNALS_FABRIC_SWAP_POINT: when the external-signals-fabric migration
      // lands, route these through the signals-fabric adapter instead.

      // COMPLETE open-PR set — REST, no Search slot (§17.6: drives open/stale).
      const openPrs = await listOpenPrs(repo.installationId, repo.repoFullName);

      // Windowed merged PRs — GitHub Search (30/min cap) → concurrency slot.
      const mergedPrs = await withGithubSearchSlot(ctx.workspaceId, () =>
        searchPrs(repo.installationId, {
          repo: repo.repoFullName,
          state: "merged",
          mergedSince: windowStart,
          limit: FETCH_LIMIT,
        }),
      );

      // Windowed commits — REST, no Search slot.
      const commits = await listCommits(repo.installationId, {
        repoFullName: repo.repoFullName,
        since: windowStart,
        limit: FETCH_LIMIT,
      });

      allOpenPrs.push(...openPrs);
      allMergedPrs.push(...mergedPrs);
      allCommits.push(...commits);
    } catch (err) {
      const be = mapOctokitError(err);
      if (be.kind === "rate_limited") {
        // Short-circuit the whole call (same as Task 5).
        return { status: "unavailable", reason: RATE_LIMIT_REASON };
      }
      // Other errors → skip this repo, keep going (best-effort).
      continue;
    }
  }

  // (8) Velocity. §17.6: open/stale counts come from the COMPLETE listOpenPrs set,
  // merged metrics from the windowed search. Open PRs carry state:"open",
  // mergedAt:null; merged PRs carry state:"merged" + real mergedAt.
  const velocityPrs = [
    ...allOpenPrs.map((p) => ({
      createdAt: new Date(p.createdAt),
      mergedAt: p.mergedAt ? new Date(p.mergedAt) : null,
      state: p.state,
      updatedAt: new Date(p.updatedAt),
    })),
    ...allMergedPrs.map((p) => ({
      createdAt: new Date(p.createdAt),
      mergedAt: p.mergedAt ? new Date(p.mergedAt) : null,
      state: p.state,
      updatedAt: new Date(p.updatedAt),
    })),
  ];
  const velocityCommits = allCommits.map((c) => ({ committedAt: new Date(c.committedAt) }));
  const velocity = computeVelocity(velocityPrs, velocityCommits, windowDays, now);

  // (9) recentPrs (display): windowed MERGED PRs sorted updatedAt desc, capped.
  // Open-PR detail display is out of scope for v1 — open PRs are represented in
  // the velocity counts only. listOpenPrs returns a slim shape (no title/author),
  // so it cannot populate the full GithubPrRow. (§17.6 / spec note.)
  const recentPrs: GithubPrRow[] = [...allMergedPrs]
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
    .slice(0, DISPLAY_CAP)
    .map((p) => ({ ...p, linkedInitiativeIds: linkedInitiativeIdsFor(p.repo) }));

  // recentCommits (display): sorted committedAt desc, capped.
  const recentCommits: GithubCommitRow[] = [...allCommits]
    .sort((a, b) => (a.committedAt < b.committedAt ? 1 : a.committedAt > b.committedAt ? -1 : 0))
    .slice(0, DISPLAY_CAP)
    .map((c) => ({ ...c, linkedInitiativeIds: linkedInitiativeIdsFor(c.repo) }));

  // (10)
  return {
    status: "ok",
    data: {
      initiativeId: input.initiativeId,
      initiativeTitle: initiative!.title,
      linkedRepos,
      recentPrs,
      recentCommits,
      velocity,
    },
  };
}
