/**
 * Pull requests by Key Result.
 *
 * A stored list of the workspace's recent pull requests, each with an optional
 * link to a Key Result. The sync reads GitHub with the installation's own
 * token and needs no webhook, so a server on localhost fills the list too. A
 * person sorts a pull request under a Key Result. Pace can propose a sort,
 * which comes back as a preview and is stored only when the person saves it.
 *
 * Spec: docs/superpowers/specs/2026-11-10-small-team-first-run-design.md
 */

import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { githubPullRequests, keyResults, objectives, plans } from "@shared/schema";
import type {
  PullRequestAssignment,
  PullRequestItem,
  PullRequestKeyResult,
  PullRequestSuggestion,
  PullRequestSyncResult,
} from "@shared/github-pull-requests";
import { db } from "../../../db";
import { getGithubInstallationByWorkspace } from "../../../storage";
import { getModelClient, isAiConfigured, type ModelRole } from "../../ai/provider";
import { stripFence } from "../../ai/strip-fence";
import { checkTokenBudget, consumeTokens } from "../../billing/token-tracker";
import { listRecentPrs, type GithubRecentPr } from "./client";
import { recordPullRequestTask, workspaceTeamKeys } from "../../tasks/pr-link";

export const PR_WINDOW_DAYS = 30;
const SYNC_MIN_INTERVAL_MS = 60_000;
const UPSERT_CHUNK = 100;
const SUGGEST_BATCH = 25;
const SUGGEST_MAX_PRS = 100;
const SUGGEST_MAX_KEY_RESULTS = 200;
const MIN_CONFIDENCE = 0.6;
// The same three statuses the agent API calls a live plan (control-plane/priorities.ts).
const LIVE_PLAN_STATUSES = ["active", "on_track", "at_risk"] as const;

function windowStart(): Date {
  return new Date(Date.now() - PR_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/** Merged inside the window, or open and still active inside it. */
function inWindow(workspaceId: string) {
  const since = windowStart();
  return and(
    eq(githubPullRequests.workspaceId, workspaceId),
    or(
      and(eq(githubPullRequests.state, "merged"), gte(githubPullRequests.mergedAt, since)),
      and(eq(githubPullRequests.state, "open"), gte(githubPullRequests.lastActivityAt, since)),
    ),
  );
}

const newestFirst = [
  desc(sql`coalesce(${githubPullRequests.mergedAt}, ${githubPullRequests.lastActivityAt})`),
  asc(githubPullRequests.repoFullName),
  desc(githubPullRequests.number),
];

// ============================================================================
// Sync
// ============================================================================

// ponytail: both maps live in this process. Two app instances each read GitHub
// once a minute for a workspace; move the stamp to github_installations if
// GitHub's rate limit ever notices.
const lastSyncAt = new Map<string, number>();
const inFlight = new Map<string, Promise<PullRequestSyncResult>>();

/**
 * Bring the stored list up to date with GitHub. At most one read a minute for
 * each workspace, and two callers at the same moment share one read. Throws
 * when GitHub cannot be read, and a failed read does not count as fresh.
 */
export function syncPullRequests(workspaceId: string): Promise<PullRequestSyncResult> {
  const running = inFlight.get(workspaceId);
  if (running) return running;
  if (Date.now() - (lastSyncAt.get(workspaceId) ?? 0) < SYNC_MIN_INTERVAL_MS) {
    return Promise.resolve({ status: "fresh" });
  }
  const run = runSync(workspaceId).finally(() => inFlight.delete(workspaceId));
  inFlight.set(workspaceId, run);
  return run;
}

async function runSync(workspaceId: string): Promise<PullRequestSyncResult> {
  const installation = await getGithubInstallationByWorkspace(workspaceId);
  if (!installation) return { status: "not_connected" };

  const prs = await listRecentPrs(installation.installationId, {
    accountLogin: installation.accountLogin,
    accountType: installation.accountType,
    since: windowStart(),
  });

  // A search page can repeat an item when results shift between two calls, and
  // one INSERT cannot touch the same row twice.
  const unique = new Map<string, GithubRecentPr>();
  for (const pr of prs) {
    const key = `${pr.repo}#${pr.number}`;
    if (!unique.has(key)) unique.set(key, pr);
  }
  // ponytail: the key is the repository's name, so a renamed repository's pull
  // requests come back as new rows and the old ones age out of the window.
  // Key on GitHub's own id if that ever confuses someone.
  const recent = Array.from(unique.values());
  const rows = recent.map((pr) => ({
    workspaceId,
    repoFullName: pr.repo.slice(0, 255),
    number: pr.number,
    title: pr.title.slice(0, 500),
    authorLogin: pr.authorLogin?.slice(0, 255) ?? null,
    headBranch: pr.headBranch?.slice(0, 255) ?? null,
    state: pr.state,
    openedAt: new Date(pr.openedAt),
    mergedAt: pr.mergedAt ? new Date(pr.mergedAt) : null,
    lastActivityAt: new Date(pr.lastActivityAt),
  }));

  const stored = await storedPullRequests(workspaceId, rows);
  await upsertPullRequestRows(rows);
  const teamKeys = await workspaceTeamKeys(workspaceId);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    await recordPullRequestTask({ ...row, fromFork: recent[i].fromFork }, stored.get(`${row.repoFullName}#${row.number}`), teamKeys);
  }

  lastSyncAt.set(workspaceId, Date.now());
  return { status: "synced", count: rows.length };
}

/** Insert or refresh pull request rows; the sync and the webhook both store through here. */
export async function upsertPullRequestRows(rows: Array<typeof githubPullRequests.$inferInsert>): Promise<void> {
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    await db
      .insert(githubPullRequests)
      .values(rows.slice(i, i + UPSERT_CHUNK))
      .onConflictDoUpdate({
        target: [
          githubPullRequests.workspaceId,
          githubPullRequests.repoFullName,
          githubPullRequests.number,
        ],
        // Never keyResultId or sortedAt: those two are the person's.
        set: {
          title: sql`excluded.title`,
          authorLogin: sql`excluded.author_login`,
          headBranch: sql`excluded.head_branch`,
          state: sql`excluded.state`,
          mergedAt: sql`excluded.merged_at`,
          lastActivityAt: sql`excluded.last_activity_at`,
          updatedAt: sql`now()`,
        },
      });
  }
}

/** The stored state and task link of these pull requests of a workspace, by "repo#number". */
export async function storedPullRequests(
  workspaceId: string,
  prs: Array<{ repoFullName: string; number: number }>,
): Promise<Map<string, { state: "open" | "merged" | "closed"; taskId: string | null }>> {
  if (prs.length === 0) return new Map();
  const found = await db
    .select({
      repoFullName: githubPullRequests.repoFullName,
      number: githubPullRequests.number,
      state: githubPullRequests.state,
      taskId: githubPullRequests.taskId,
    })
    .from(githubPullRequests)
    .where(
      and(
        eq(githubPullRequests.workspaceId, workspaceId),
        // Repo and number each narrow the read; the map below keeps only exact pairs.
        inArray(githubPullRequests.repoFullName, Array.from(new Set(prs.map((p) => p.repoFullName)))),
        inArray(githubPullRequests.number, Array.from(new Set(prs.map((p) => p.number)))),
      ),
    );
  return new Map(found.map((r) => [`${r.repoFullName}#${r.number}`, { state: r.state, taskId: r.taskId }]));
}

/** Test seam: forget when each workspace was last read. */
export function _resetSyncStateForTests(): void {
  lastSyncAt.clear();
  inFlight.clear();
}

// ============================================================================
// Read
// ============================================================================

export async function listPullRequests(
  workspaceId: string,
  limit: number,
): Promise<{ pullRequests: PullRequestItem[]; total: number }> {
  const where = inWindow(workspaceId);
  const [rows, counted] = await Promise.all([
    db.select().from(githubPullRequests).where(where).orderBy(...newestFirst).limit(limit),
    db.select({ total: sql<number>`count(*)::int` }).from(githubPullRequests).where(where),
  ]);
  return {
    total: Number(counted[0]?.total ?? 0),
    pullRequests: rows.map((row) => ({
      id: row.id,
      repo: row.repoFullName,
      number: row.number,
      title: row.title,
      authorLogin: row.authorLogin,
      headBranch: row.headBranch,
      // inWindow() never returns a pull request that was closed without a merge.
      state: row.state === "merged" ? "merged" : "open",
      openedAt: row.openedAt.toISOString(),
      mergedAt: row.mergedAt ? row.mergedAt.toISOString() : null,
      keyResultId: row.keyResultId,
      sorted: row.sortedAt !== null,
    })),
  };
}

/**
 * The Key Results a pull request can sit under: those of live plans, plus the
 * ones in `alsoIds` (already linked, whatever became of their plan), so a
 * linked pull request never points at a heading that is missing.
 */
export async function listSortableKeyResults(
  workspaceId: string,
  alsoIds: string[] = [],
): Promise<PullRequestKeyResult[]> {
  const live = inArray(plans.status, [...LIVE_PLAN_STATUSES]);
  return db
    .select({
      id: keyResults.id,
      title: keyResults.title,
      planId: plans.id,
      planName: plans.name,
    })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        alsoIds.length > 0 ? or(live, inArray(keyResults.id, alsoIds)) : live,
      ),
    )
    .orderBy(asc(plans.name), asc(plans.id), asc(objectives.orderIndex), asc(keyResults.orderIndex), asc(keyResults.id))
    .limit(500);
}

// ============================================================================
// Sort by hand
// ============================================================================

/**
 * Place pull requests under Key Results (or under none). Returns how many
 * were placed, or null when any pull request or Key Result is not this
 * workspace's: then nothing is written, so a caller cannot learn which of its
 * ids exist somewhere else.
 */
export async function setPullRequestKeyResults(
  workspaceId: string,
  assignments: PullRequestAssignment[],
): Promise<number | null> {
  // The last word wins when one pull request is named twice.
  const target = new Map<string, string | null>();
  for (const a of assignments) target.set(a.pullRequestId, a.keyResultId);
  const prIds = Array.from(target.keys());
  if (prIds.length === 0) return 0;
  const krIds = Array.from(
    new Set(Array.from(target.values()).filter((id): id is string => id !== null)),
  );

  const [ownPrs, ownKrs] = await Promise.all([
    db
      .select({ id: githubPullRequests.id })
      .from(githubPullRequests)
      .where(and(eq(githubPullRequests.workspaceId, workspaceId), inArray(githubPullRequests.id, prIds))),
    krIds.length === 0
      ? Promise.resolve([])
      : db
          .select({ id: keyResults.id })
          .from(keyResults)
          .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
          .innerJoin(plans, eq(objectives.planId, plans.id))
          .where(and(eq(plans.workspaceId, workspaceId), inArray(keyResults.id, krIds))),
  ]);
  if (ownPrs.length !== prIds.length || ownKrs.length !== krIds.length) return null;

  const byKeyResult = new Map<string | null, string[]>();
  target.forEach((krId, prId) => {
    byKeyResult.set(krId, [...(byKeyResult.get(krId) ?? []), prId]);
  });
  const now = new Date();
  await db.transaction(async (tx) => {
    for (const [krId, ids] of Array.from(byKeyResult.entries())) {
      await tx
        .update(githubPullRequests)
        .set({ keyResultId: krId, sortedAt: now, updatedAt: now })
        .where(and(eq(githubPullRequests.workspaceId, workspaceId), inArray(githubPullRequests.id, ids)));
    }
  });
  return prIds.length;
}

// ============================================================================
// Ask Pace to sort
// ============================================================================

interface UnsortedPr {
  id: string;
  repo: string;
  title: string;
  headBranch: string | null;
}

export type SuggestOutcome =
  | { status: "ok"; asked: number; unread: number; suggestions: PullRequestSuggestion[] }
  | { status: "budget" }
  | { status: "locked" };

export const SORT_SYSTEM_PROMPT =
  "You sort GitHub pull requests under the Key Result whose number the work moves. Most pull requests move none of them: docs, session logs, plans, tests, CI, refactors, dependency bumps and work on other features stay unsorted. Link a pull request only when its title or branch names the same feature, product area or metric as the Key Result. A shared broad word, such as the product's or assistant's name, is not a match on its own. When in doubt, leave it out: a wrong link is worse than a missing one.";

/**
 * Ask the interface model where the pull requests nobody has sorted yet
 * belong. Stores nothing. Throws when no model client can be built, or when
 * every batch fails.
 */
export async function suggestKeyResults(workspaceId: string, userId: string): Promise<SuggestOutcome> {
  const budget = await checkTokenBudget(workspaceId);
  if (!budget.allowed) return budget.locked ? { status: "locked" } : { status: "budget" };

  const [unsorted, live, counted] = await Promise.all([
    db
      .select({
        id: githubPullRequests.id,
        repo: githubPullRequests.repoFullName,
        title: githubPullRequests.title,
        headBranch: githubPullRequests.headBranch,
      })
      .from(githubPullRequests)
      // sortedAt is set whenever a person places a pull request, under a Key
      // Result or under none, so "nobody has sorted it" is this one test.
      .where(and(inWindow(workspaceId), isNull(githubPullRequests.sortedAt)))
      .orderBy(...newestFirst)
      .limit(SUGGEST_MAX_PRS),
    listSortableKeyResults(workspaceId),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(githubPullRequests)
      .where(and(inWindow(workspaceId), isNull(githubPullRequests.sortedAt))),
  ]);
  // Pace reads the newest SUGGEST_MAX_PRS; the rest wait for the next ask.
  const unread = Math.max(0, Number(counted[0]?.total ?? 0) - unsorted.length);
  // ponytail: the first 200 Key Results reach the prompt. A workspace with more
  // live ones than that needs a narrowing step first (by team, or by plan).
  const candidates = live.slice(0, SUGGEST_MAX_KEY_RESULTS);
  if (unsorted.length === 0 || candidates.length === 0) {
    return { status: "ok", asked: 0, unread: 0, suggestions: [] };
  }

  // The engine model: on a 2026-11-30 eval (154 pull requests, 3 Key Results)
  // the interface model linked about two in five wrong with this prompt, the
  // engine about one in ten. At 80% of the budget it steps down like chat does,
  // and a policy that names no engine model keeps the interface one.
  const role: ModelRole =
    (budget.meterMode === "observe" || budget.usagePercent < 80) && (await isAiConfigured(workspaceId, "engine"))
      ? "engine"
      : "interface";
  const { client, modelId } = await getModelClient(role, { workspaceId });

  const suggestions: PullRequestSuggestion[] = [];
  let batches = 0;
  let failed = 0;
  let lastError: unknown;
  for (let i = 0; i < unsorted.length; i += SUGGEST_BATCH) {
    const batch = unsorted.slice(i, i + SUGGEST_BATCH);
    batches++;
    try {
      const response = await client.messages.create({
        model: modelId,
        // Room to spare: a reasoning model spends from the same allowance
        // before it writes a word of the answer.
        max_tokens: 4096,
        system: SORT_SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildSortPrompt(candidates, batch) }],
      });
      consumeTokens({
        workspaceId,
        userId,
        model: role,
        modelId,
        requestType: "github_pr_sort",
        promptTokens: response.usage.input_tokens,
        completionTokens: response.usage.output_tokens,
      }).catch((err) => console.error("[pull-requests] consumeTokens failed:", err));

      // A cut-off answer is half a JSON array: nothing in it can be trusted.
      if (response.stop_reason === "max_tokens") continue;
      const text = response.content
        .filter((block) => block.type === "text")
        .map((block) => (block as { text: string }).text)
        .join("");
      suggestions.push(...parseSuggestions(text, batch, candidates));
    } catch (err) {
      failed++;
      lastError = err;
      console.error("[pull-requests] sort batch failed:", err);
    }
  }
  if (failed === batches) throw lastError;

  return { status: "ok", asked: unsorted.length, unread, suggestions };
}

// Titles and branch names are other people's text. The model answers with
// list positions only, parseSuggestions() drops any position that is not on
// the two lists, and nothing is stored until a person saves the preview, so
// the worst a hostile title can do is a wrong line in that preview.
export function buildSortPrompt(candidates: PullRequestKeyResult[], batch: UnsortedPr[]): string {
  const krLines = candidates.map((kr, i) => `K${i + 1}. ${kr.title} (plan: ${kr.planName})`).join("\n");
  const prLines = batch
    .map((pr, i) => `P${i + 1}. repo="${pr.repo}" branch="${pr.headBranch ?? "unknown"}" :: ${pr.title}`)
    .join("\n");

  return `## Key Results
${krLines}

## Pull requests
${prLines}

## Task
For each pull request, pick the ONE Key Result its work clearly serves. Leave a pull request out when no Key Result is a clear match.

Return ONLY a JSON array, with no markdown fences and no commentary:
[{"pr": <the number after P>, "kr": <the number after K>, "evidence": "<words copied from the pull request's title or branch>", "confidence": <0.0 to 1.0>}]

Rules:
- Use only the numbers from the two lists above.
- At most one item for each pull request.
- "evidence" is copied exactly from the pull request's title or branch: the words that name the Key Result's feature, area or metric. No such words means no match.
- Leave out any match you would give a confidence under ${MIN_CONFIDENCE}.`;
}

/**
 * The JSON array that ends the answer. The engine model often reasons in prose
 * first and puts the array last, against the prompt; on 2026-11-30 that
 * dropped every link of a production sort.
 */
function lastJsonArray(text: string): unknown[] | null {
  const end = text.lastIndexOf("]");
  for (let start = text.indexOf("["); start !== -1 && start < end; start = text.indexOf("[", start + 1)) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // not the array yet: a bracket in the prose
    }
  }
  return null;
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Evidence of three or more letters that appears in the pull request's title or branch. */
function isQuoted(evidence: unknown, pr: { title: string; headBranch: string | null }): boolean {
  if (typeof evidence !== "string") return false;
  const quoted = squash(evidence);
  return quoted.length >= 3 && ` ${squash(`${pr.title} ${pr.headBranch ?? ""}`)} `.includes(` ${quoted} `);
}

/** Turn the model's answer into suggestions, dropping everything that is not on the two lists or not grounded in the pull request's own words. */
export function parseSuggestions(
  text: string,
  batch: Array<{ id: string; title: string; headBranch: string | null }>,
  candidates: Array<{ id: string }>,
): PullRequestSuggestion[] {
  const parsed = lastJsonArray(stripFence(text));
  if (!parsed) return [];

  const byPr = new Map<string, PullRequestSuggestion>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const { pr, kr, confidence, evidence } = item as Record<string, unknown>;
    if (typeof pr !== "number" || typeof kr !== "number" || typeof confidence !== "number") continue;
    if (!Number.isInteger(pr) || !Number.isInteger(kr)) continue;
    const pullRequest = batch[pr - 1];
    const keyResult = candidates[kr - 1];
    if (!pullRequest || !keyResult) continue;
    // The model must quote the pull request's own words; a link it cannot
    // ground in the title or branch is a guess.
    if (!isQuoted(evidence, pullRequest)) continue;
    if (!(confidence >= MIN_CONFIDENCE) || byPr.has(pullRequest.id)) continue;
    byPr.set(pullRequest.id, {
      pullRequestId: pullRequest.id,
      keyResultId: keyResult.id,
      confidence: Math.min(1, confidence),
    });
  }
  return Array.from(byPr.values());
}
