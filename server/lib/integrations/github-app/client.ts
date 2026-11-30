/**
 * GitHub App client — installation tokens, repo listing, webhook signature verify.
 *
 * Uses @octokit/auth-app to mint short-lived installation tokens (1 hour TTL)
 * and @octokit/rest to call the GitHub REST API. We never persist installation
 * tokens — they're regenerated on demand and cached in memory only.
 *
 * Env vars required:
 *   GITHUB_APP_ID
 *   GITHUB_APP_PRIVATE_KEY  (base64-encoded PEM)
 *   GITHUB_APP_WEBHOOK_SECRET
 *   GITHUB_APP_CLIENT_ID
 *   GITHUB_APP_CLIENT_SECRET
 *   GITHUB_APP_SLUG
 */

import crypto from "crypto";
import type { createAppAuth as CreateAppAuthFn } from "@octokit/auth-app";
import type { Octokit as OctokitType } from "@octokit/rest";
import type { IssueItem } from "../../onboarding/signal-reads";

interface CachedToken {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<string, CachedToken>();
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // refresh 5 min before expiry

/**
 * Test-only: clear the in-memory installation-token cache. Call in a test
 * `beforeEach` so a cached token from a prior test (same installationId) can't
 * bypass the auth mock and serve a stale instance.
 */
export function _resetTokenCacheForTests(): void {
  tokenCache.clear();
}

// @octokit/auth-app and @octokit/rest are ESM-only. Our server bundles to CJS,
// so we must load them via dynamic import() (esbuild preserves dynamic import
// in CJS output). Cache the resolved modules so we only pay the import cost once.
let octokitModulePromise: Promise<{
  createAppAuth: typeof CreateAppAuthFn;
  Octokit: typeof OctokitType;
}> | null = null;

async function loadOctokit() {
  if (!octokitModulePromise) {
    octokitModulePromise = (async () => {
      const [authApp, rest] = await Promise.all([
        import("@octokit/auth-app"),
        import("@octokit/rest"),
      ]);
      return { createAppAuth: authApp.createAppAuth, Octokit: rest.Octokit };
    })();
  }
  return octokitModulePromise;
}

function getPrivateKey(): string {
  let raw = process.env.GITHUB_APP_PRIVATE_KEY;
  if (!raw) throw new Error("GITHUB_APP_PRIVATE_KEY env var is not set");
  // Strip leading/trailing whitespace and stray "=" that can sneak in during paste
  raw = raw.trim().replace(/^=+/, "");

  // Format 1: Raw PEM with literal \n escape sequences (common in env vars)
  if (raw.includes("\\n")) {
    const pem = raw.replace(/\\n/g, "\n");
    if (pem.includes("-----BEGIN")) return pem;
  }

  // Format 2: Raw PEM with actual newlines preserved
  if (raw.startsWith("-----BEGIN")) {
    return raw;
  }

  // Format 3: Raw PEM pasted without newlines (header + body + footer concatenated)
  if (raw.includes("-----BEGIN")) {
    // Reconstruct newlines around the header/footer markers
    return raw
      .replace(/(-----BEGIN[^-]+-----)/, "$1\n")
      .replace(/(-----END[^-]+-----)/, "\n$1\n");
  }

  // Format 4: Base64-encoded PEM
  const decoded = Buffer.from(raw, "base64").toString("utf8");
  if (decoded.length > 0 && decoded.includes("-----BEGIN")) {
    return decoded;
  }

  // Nothing worked — show diagnostic info (safe: only shows format, not key material)
  throw new Error(
    `GITHUB_APP_PRIVATE_KEY is not a valid PEM key. ` +
    `Raw length: ${raw.length}, starts with: "${raw.slice(0, 10)}", ` +
    `decoded length: ${decoded.length}. ` +
    `Set the env var to the raw PEM file contents (with \\n for newlines).`
  );
}

function getAppId(): string {
  const id = process.env.GITHUB_APP_ID;
  if (!id) throw new Error("GITHUB_APP_ID env var is not set");
  return id;
}

/**
 * Get an authenticated Octokit instance for an installation. Caches the token
 * in memory and refreshes when within 5 minutes of expiry.
 */
export async function getInstallationOctokit(installationId: string | number): Promise<OctokitType> {
  const { createAppAuth, Octokit } = await loadOctokit();
  const idStr = String(installationId);
  const cached = tokenCache.get(idStr);
  const now = Date.now();

  if (cached && cached.expiresAt - TOKEN_REFRESH_BUFFER_MS > now) {
    return new Octokit({ auth: cached.token });
  }

  const auth = createAppAuth({
    appId: getAppId(),
    privateKey: getPrivateKey(),
    installationId: Number(installationId),
  });

  const installationAuth = await auth({ type: "installation" });
  const expiresAt = installationAuth.expiresAt
    ? new Date(installationAuth.expiresAt).getTime()
    : now + 60 * 60 * 1000; // fallback 1h

  tokenCache.set(idStr, { token: installationAuth.token, expiresAt });
  return new Octokit({ auth: installationAuth.token });
}

/**
 * List repos accessible to a given installation. Used by the manual mapping
 * picker on the initiative detail page.
 */
export async function listInstallationRepos(installationId: string | number) {
  const octokit = await getInstallationOctokit(installationId);
  const repos: Array<{ id: number; full_name: string; private: boolean; default_branch: string }> = [];
  let page = 1;
  while (true) {
    const { data } = await octokit.request("GET /installation/repositories", {
      per_page: 100,
      page,
    });
    for (const r of data.repositories) {
      repos.push({
        id: r.id,
        full_name: r.full_name,
        private: r.private,
        default_branch: r.default_branch,
      });
    }
    if (data.repositories.length < 100) break;
    page++;
    if (page > 20) break; // hard cap
  }
  return repos;
}

/**
 * List branches for a specific repo, used by the branch picker.
 */
export async function listRepoBranches(installationId: string | number, repoFullName: string) {
  const [owner, repo] = repoFullName.split("/");
  if (!owner || !repo) throw new Error(`Invalid repo: ${repoFullName}`);
  const octokit = await getInstallationOctokit(installationId);
  const { data } = await octokit.request("GET /repos/{owner}/{repo}/branches", {
    owner,
    repo,
    per_page: 100,
  });
  return data.map((b) => ({ name: b.name, protected: b.protected }));
}

/**
 * Verify a GitHub webhook signature using the configured webhook secret.
 * Constant-time comparison via crypto.timingSafeEqual to prevent timing attacks.
 *
 * GitHub sends X-Hub-Signature-256 as "sha256=<hex>". We expect that exact format.
 * Caller MUST pass the raw request body (not the parsed JSON), or signatures will
 * never validate.
 */
export function verifyWebhookSignature(rawBody: Buffer | string, signatureHeader: string | undefined): boolean {
  const secret = process.env.GITHUB_APP_WEBHOOK_SECRET;
  if (!secret) {
    console.warn("[github-app] GITHUB_APP_WEBHOOK_SECRET not set — refusing all webhooks");
    return false;
  }
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;

  const expected = signatureHeader.slice(7); // strip "sha256="
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;

  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(body);
  const computed = hmac.digest("hex");

  // Both must be the same length for timingSafeEqual; defensive check.
  if (expected.length !== computed.length) return false;

  try {
    return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(computed, "hex"));
  } catch {
    return false;
  }
}

/**
 * Build the install URL the user clicks to install the GitHub App on their org.
 * The state param is opaque to GitHub and round-trips back to our callback so
 * we can associate the installation with the right workspace.
 */
export function buildInstallUrl(state: string): string {
  const slug = process.env.GITHUB_APP_SLUG;
  if (!slug) throw new Error("GITHUB_APP_SLUG env var is not set");
  return `https://github.com/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`;
}

/**
 * Get an Octokit instance authenticated as the GitHub App itself (JWT auth).
 * Required for App-level endpoints like GET /app/installations/{installation_id}.
 *
 * Uses explicit token generation (same pattern as getInstallationOctokit) rather
 * than authStrategy, which can break with dynamically-imported ESM modules.
 */
export async function getAppOctokit(): Promise<OctokitType> {
  const { createAppAuth, Octokit } = await loadOctokit();
  const auth = createAppAuth({
    appId: getAppId(),
    privateKey: getPrivateKey(),
  });
  const { token } = await auth({ type: "app" });
  return new Octokit({ auth: token });
}

export function isGithubAppConfigured(): boolean {
  return !!(
    process.env.GITHUB_APP_ID &&
    process.env.GITHUB_APP_PRIVATE_KEY &&
    process.env.GITHUB_APP_WEBHOOK_SECRET &&
    process.env.GITHUB_APP_SLUG
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Pace GitHub read-tool wrappers (spec §17.3, §5.2, §17.8, §17.6)
// ──────────────────────────────────────────────────────────────────────────────

export interface GithubPrResult {
  number: number;
  repo: string;            // "org/repo" (from repository.nameWithOwner)
  title: string;
  state: "open" | "closed" | "merged";   // lowercased from GraphQL OPEN/CLOSED/MERGED
  authorLogin: string;     // author.login; "" if author is null (ghost user)
  authorName: string | null;  // author.name when the author is a User; else null
  draft: boolean;          // from isDraft
  reviewDecision: "approved" | "changes_requested" | "review_required" | null; // lowercased
  createdAt: string;       // ISO
  updatedAt: string;       // ISO
  mergedAt: string | null; // ISO or null
  url: string;
}

/**
 * Search PRs for a single repo using the GitHub GraphQL search API.
 * Uses GraphQL (not REST) because only GraphQL returns reviewDecision,
 * mergedAt, and draft in a single call. (spec §17.3)
 *
 * NOTE: the GraphQL search API has a 30 req/min cap. Per-workspace
 * concurrency caps that respect it are the handler's responsibility
 * (a later task), not this wrapper's.
 *
 * // SIGNALS_FABRIC_SWAP_POINT: replace octokit.graphql call with
 * // signals-fabric adapter when external-signals-fabric migration lands.
 */
export async function searchPrs(
  installationId: string | number,
  opts: {
    repo: string;          // "org/repo" — REQUIRED here
    state?: "open" | "closed" | "merged" | "all";  // default "open"
    author?: string;       // GitHub username
    mergedSince?: string;  // ISO date — for "what shipped" windows
    query?: string;        // free-text appended to the search query
    limit?: number;        // default 20, max 50
  },
): Promise<GithubPrResult[]> {
  const octokit = await getInstallationOctokit(installationId);
  const first = Math.min(opts.limit ?? 20, 50);

  // Build the GitHub search query string (spec §17.3 qualifiers).
  // IMPORTANT: never emit `state:"merged"` — merge state uses is:merged / is:unmerged.
  const parts: string[] = ["is:pr", `repo:${opts.repo}`];
  const state = opts.state ?? "open";
  if (state === "open") {
    parts.push("is:open");
  } else if (state === "merged") {
    parts.push("is:merged");
  } else if (state === "closed") {
    // "closed but NOT merged" — distinct from is:merged
    parts.push("is:closed", "is:unmerged");
  }
  // state === "all" → omit any state/merge qualifier

  // mergedSince → merged:>=<date> (NOT updated: — an updated PR may have merged months ago)
  if (opts.mergedSince) {
    parts.push(`merged:>=${opts.mergedSince}`);
  }
  if (opts.author) {
    parts.push(`author:${opts.author}`);
  }
  if (opts.query) {
    parts.push(opts.query);
  }

  const q = parts.join(" ");

  const gqlQuery = `
    query($q: String!, $first: Int!) {
      search(query: $q, type: ISSUE, first: $first) {
        nodes {
          ... on PullRequest {
            number
            title
            state
            isDraft
            reviewDecision
            createdAt
            updatedAt
            mergedAt
            url
            author { login ... on User { name } }
            repository { nameWithOwner }
          }
        }
      }
    }
  `;

  // octokit.graphql is not on OctokitType by default — it's patched in at
  // runtime by @octokit/graphql (bundled with @octokit/rest via @octokit/core).
  const result = await (octokit as unknown as {
    graphql: <T>(query: string, vars: Record<string, unknown>) => Promise<T>;
  }).graphql<{
    search: {
      nodes: Array<{
        number?: number;
        title?: string;
        state?: string;
        isDraft?: boolean;
        reviewDecision?: string | null;
        createdAt?: string;
        updatedAt?: string;
        mergedAt?: string | null;
        url?: string;
        author?: { login: string; name?: string | null } | null;
        repository?: { nameWithOwner: string };
      }>;
    };
  }>(gqlQuery, { q, first });

  return result.search.nodes
    .filter((node) => node.number !== undefined) // skip non-PR nodes (type guard)
    .map((node) => {
      const rawState = (node.state ?? "OPEN").toUpperCase();
      const state: GithubPrResult["state"] =
        rawState === "MERGED" ? "merged" :
        rawState === "CLOSED" ? "closed" : "open";

      const rawDecision = node.reviewDecision ?? null;
      let reviewDecision: GithubPrResult["reviewDecision"] = null;
      if (rawDecision) {
        const d = rawDecision.toUpperCase();
        if (d === "APPROVED") reviewDecision = "approved";
        else if (d === "CHANGES_REQUESTED") reviewDecision = "changes_requested";
        else if (d === "REVIEW_REQUIRED") reviewDecision = "review_required";
      }

      return {
        number: node.number!,
        repo: node.repository?.nameWithOwner ?? opts.repo,
        title: node.title ?? "",
        state,
        authorLogin: node.author?.login ?? "",
        authorName: node.author?.name ?? null,
        draft: node.isDraft ?? false,
        reviewDecision,
        createdAt: node.createdAt ?? "",
        updatedAt: node.updatedAt ?? "",
        mergedAt: node.mergedAt ?? null,
        url: node.url ?? "",
      };
    });
}

export interface GithubCommitResult {
  sha: string;
  repo: string;            // echo opts.repoFullName
  message: string;         // FIRST LINE ONLY (split on "\n", take [0])
  authorLogin: string | null;  // commit.author?.login (GitHub identity; null if unmatched)
  authorName: string | null;   // commit.commit.author?.name (unverified metadata)
  committedAt: string;     // ISO — commit.commit.committer?.date ?? commit.commit.author?.date
  url: string;             // commit.html_url
}

/**
 * List commits for a repo branch. (spec §5.2, §17.8)
 * NOTE: there is NO commit-message search (spec §17.8 explicitly prohibits it).
 * Do not add a query/message-search param.
 *
 * // SIGNALS_FABRIC_SWAP_POINT: replace octokit.request call with
 * // signals-fabric adapter when external-signals-fabric migration lands.
 */
export async function listCommits(
  installationId: string | number,
  opts: {
    repoFullName: string;  // "org/repo"
    branch?: string;       // maps to `sha` param; default = repo default branch (omit param)
    author?: string;
    since?: string;        // ISO
    limit?: number;        // default 20, max 50
  },
): Promise<GithubCommitResult[]> {
  const [owner, repo] = opts.repoFullName.split("/");
  if (!owner || !repo) throw new Error(`Invalid repo: ${opts.repoFullName}`);

  const octokit = await getInstallationOctokit(installationId);
  const perPage = Math.min(opts.limit ?? 20, 50);

  // Build params object, omitting undefined values so Octokit doesn't send them.
  const params: Record<string, unknown> = { owner, repo, per_page: perPage };
  if (opts.branch !== undefined) params.sha = opts.branch;
  if (opts.author !== undefined) params.author = opts.author;
  if (opts.since !== undefined) params.since = opts.since;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await octokit.request("GET /repos/{owner}/{repo}/commits", params as any);

  return (data as Array<{
    sha: string;
    html_url: string;
    commit: {
      message: string;
      author?: { name?: string; date?: string } | null;
      committer?: { date?: string } | null;
    };
    author?: { login: string } | null;
  }>).map((commit) => ({
    sha: commit.sha,
    repo: opts.repoFullName,
    message: commit.commit.message.split("\n")[0],
    authorLogin: commit.author?.login ?? null,
    authorName: commit.commit.author?.name ?? null,
    committedAt: commit.commit.committer?.date ?? commit.commit.author?.date ?? "",
    url: commit.html_url,
  }));
}

/**
 * Count PRs created in the last 6 months across the workspace's GitHub installation.
 * ONE GraphQL search call (issueCount), owner-scoped via org:/user: — zero discovery
 * calls, within the onboarding sampler's 2-call/source bound. NOT searchPrs (which
 * needs a repo: arg + returns <=50 nodes with no total). Selected-repo installs count
 * only accessible repos (acceptable). THROWS on error (H6) — does NOT swallow to 0, so
 * the sampler can distinguish a transient failure (→ neutral "Connected") from a genuine
 * 0 (→ honest "0 PRs"). The caller (sampleGithub) lets the throw propagate to the
 * per-source try/catch.
 */
export async function countWorkspacePrs(
  installationId: string | number,
  opts: { accountLogin: string; accountType: string },
): Promise<number> {
  const since = new Date(Date.now() - 182 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10); // ~6 months, YYYY-MM-DD
  return countPrSearch(installationId, opts, `created:>=${since}`);
}

/**
 * F2 (2026-10-14): PRs merged in the last `days` days, for the daily
 * github_prs_merged_7d signal. Same search and throw-on-error contract (H6) as
 * countWorkspacePrs, so the ingest never writes a defaulted 0.
 */
export async function countMergedPrs(
  installationId: string | number,
  opts: { accountLogin: string; accountType: string },
  days = 7,
): Promise<number> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return countPrSearch(installationId, opts, `is:merged merged:>=${since}`);
}

/** One owner-scoped GraphQL search (issueCount) for PRs matching `qualifiers`. Throws on error. */
async function countPrSearch(
  installationId: string | number,
  opts: { accountLogin: string; accountType: string },
  qualifiers: string,
): Promise<number> {
  const ownerQualifier = opts.accountType === "Organization" ? `org:${opts.accountLogin}` : `user:${opts.accountLogin}`;
  const q = `is:pr ${ownerQualifier} ${qualifiers}`;
  const octokit = await getInstallationOctokit(installationId);
  const data = (await (octokit as unknown as {
    graphql: <T>(query: string, vars: Record<string, unknown>) => Promise<T>;
  }).graphql<{ search?: { issueCount?: number } }>(
    `query($q: String!) { search(query: $q, type: ISSUE, first: 1) { issueCount } }`,
    { q },
  ));
  return data?.search?.issueCount ?? 0;
}

export interface GithubRecentPr {
  repo: string; // "owner/name"
  number: number;
  title: string;
  authorLogin: string | null; // null for a deleted account
  headBranch: string | null;
  fromFork: boolean; // head branch in another repository
  state: "open" | "merged" | "closed"; // "closed" is closed without a merge
  openedAt: string; // ISO
  mergedAt: string | null; // ISO
  lastActivityAt: string; // ISO, GitHub's "updated at"
}

const RECENT_PR_PAGE_SIZE = 100; // the search API's maximum
const RECENT_PR_MAX_PAGES = 3;

/**
 * Pull requests the installation can see that changed on or after `since`,
 * most recently changed first. One owner-scoped search, the same org:/user:
 * qualifier as countWorkspacePrs, so it costs 1 to 3 calls however many
 * repositories there are. The search also finds the owner's public
 * repositories, so only the repositories the installation was given are kept.
 * Throws on error, so a failed read is never mistaken for "no pull requests".
 *
 * ponytail: stops at 300. A workspace that changes more pull requests than that
 * in the window loses the oldest; page further when one does.
 */
export async function listRecentPrs(
  installationId: string | number,
  opts: { accountLogin: string; accountType: string; since: Date },
): Promise<GithubRecentPr[]> {
  const ownerQualifier = opts.accountType === "Organization" ? `org:${opts.accountLogin}` : `user:${opts.accountLogin}`;
  const q = `is:pr ${ownerQualifier} updated:>=${opts.since.toISOString().slice(0, 10)} sort:updated-desc`;
  const octokit = (await getInstallationOctokit(installationId)) as unknown as {
    graphql: <T>(query: string, vars: Record<string, unknown>) => Promise<T>;
  };

  // shortcut: filtered after the search, so the 300 cap counts pull requests in
  // repositories the installation was not given; put repo: qualifiers in the
  // query if an owner's other public repositories crowd the chosen ones out.
  const chosen = new Set((await listInstallationRepos(installationId)).map((r) => r.full_name.toLowerCase()));

  const prs: GithubRecentPr[] = [];
  let after: string | null = null;
  for (let page = 0; page < RECENT_PR_MAX_PAGES; page++) {
    const data: {
      search?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
        nodes?: Array<{
          number?: number;
          title?: string;
          state?: string;
          createdAt?: string;
          updatedAt?: string;
          mergedAt?: string | null;
          headRefName?: string | null;
          isCrossRepository?: boolean;
          author?: { login?: string } | null;
          repository?: { nameWithOwner?: string };
        } | null>;
      };
    } = await octokit.graphql(
      `query($q: String!, $n: Int!, $after: String) {
        search(query: $q, type: ISSUE, first: $n, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { ... on PullRequest {
            number title state createdAt updatedAt mergedAt headRefName isCrossRepository
            author { login }
            repository { nameWithOwner }
          } }
        }
      }`,
      { q, n: RECENT_PR_PAGE_SIZE, after },
    );

    for (const node of data.search?.nodes ?? []) {
      // A node that is not a pull request comes back as an empty object.
      if (!node || typeof node.number !== "number" || !node.repository?.nameWithOwner || !node.createdAt) continue;
      if (!chosen.has(node.repository.nameWithOwner.toLowerCase())) continue;
      const raw = (node.state ?? "OPEN").toUpperCase();
      prs.push({
        repo: node.repository.nameWithOwner,
        number: node.number,
        title: node.title ?? "",
        authorLogin: node.author?.login ?? null,
        headBranch: node.headRefName ?? null,
        fromFork: node.isCrossRepository !== false, // missing reads as a fork, the safe side
        state: raw === "MERGED" ? "merged" : raw === "CLOSED" ? "closed" : "open",
        openedAt: node.createdAt,
        mergedAt: node.mergedAt ?? null,
        lastActivityAt: node.updatedAt ?? node.createdAt,
      });
    }

    after = data.search?.pageInfo?.endCursor ?? null;
    if (!data.search?.pageInfo?.hasNextPage || !after) break;
  }
  return prs;
}

export interface GithubOpenPr {
  number: number;
  createdAt: string;  // ISO (created_at)
  updatedAt: string;  // ISO (updated_at)
  mergedAt: null;     // always null for open PRs
  state: "open";
}

/**
 * Return the COMPLETE set of open PRs for a repo — fully paginated.
 * Used by velocity math for accurate openPrCount / stalePrCount (spec §17.6).
 * Must NOT be derived from capped display arrays.
 *
 * Uses REST /pulls (not GraphQL search) to stay under the 5000/hr core limit
 * instead of the 30/min search cap.
 *
 * // SIGNALS_FABRIC_SWAP_POINT: replace octokit.request pagination loop with
 * // signals-fabric adapter when external-signals-fabric migration lands.
 */
export async function listOpenPrs(
  installationId: string | number,
  repoFullName: string,
): Promise<GithubOpenPr[]> {
  const [owner, repo] = repoFullName.split("/");
  if (!owner || !repo) throw new Error(`Invalid repo: ${repoFullName}`);

  const octokit = await getInstallationOctokit(installationId);
  const prs: GithubOpenPr[] = [];
  let page = 1;

  while (true) {
    const { data } = await octokit.request("GET /repos/{owner}/{repo}/pulls", {
      owner,
      repo,
      state: "open",
      per_page: 100,
      sort: "updated",
      page,
    });

    for (const pr of data as Array<{
      number: number;
      created_at: string;
      updated_at: string;
    }>) {
      prs.push({
        number: pr.number,
        createdAt: pr.created_at,
        updatedAt: pr.updated_at,
        mergedAt: null,
        state: "open",
      });
    }

    if ((data as unknown[]).length < 100) break;
    page++;
    if (page > 20) break; // hard cap
  }

  return prs;
}

/**
 * Pure: map a GitHub GraphQL `search(type:ISSUE)` payload → IssueItem[].
 * Input shape mirrors the query fragment in listWorkspaceOpenIssues below.
 * Exported separately so it can be tested without network access.
 */
export function mapOpenIssuesWithAssignees(gql: unknown): IssueItem[] {
  const nodes = (gql as { search?: { nodes?: unknown[] } })?.search?.nodes ?? [];
  return nodes.map((n: unknown) => {
    const node = n as {
      id?: unknown;
      state?: unknown;
      updatedAt?: unknown;
      repository?: { name?: unknown };
      assignees?: { nodes?: Array<{ login?: unknown }> };
    };
    const rawState = String(node.state ?? "OPEN").toUpperCase();
    const repo = node.repository?.name != null ? String(node.repository.name) : null;
    return {
      id: String(node.id ?? ""),
      assignee: node.assignees?.nodes?.[0]?.login != null
        ? String(node.assignees.nodes[0].login)
        : null,
      state: rawState.toLowerCase(),
      closedOrMerged: rawState !== "OPEN",
      updatedAt: String(node.updatedAt ?? ""),
      projectId: repo,
      projectName: repo,
    };
  });
}

/**
 * Bounded owner-scoped open-issue read across the installation's repos.
 *
 * Uses the same org:/user: owner qualifier as countWorkspacePrs — the
 * prod-validated pattern for installation-scoped GitHub search. Single-page
 * capped at `opts.cap` (default 100); caller can check `capped` to decide
 * whether to warn the user.
 *
 * NOTE: the exact live response shape (node fields, assignees pagination)
 * should be reconfirmed against a real installation on dogfood — no GitHub
 * App credentials are available in dev to make a live call.
 */
export async function listWorkspaceOpenIssues(
  installationId: string | number,
  opts: { accountLogin: string; accountType: string; cap?: number },
): Promise<{ items: IssueItem[]; capped: boolean }> {
  const cap = opts.cap ?? 100;
  const ownerQualifier = opts.accountType === "Organization"
    ? `org:${opts.accountLogin}`
    : `user:${opts.accountLogin}`;
  const q = `is:issue is:open ${ownerQualifier}`;
  const octokit = await getInstallationOctokit(installationId);
  const res = await (octokit as unknown as {
    graphql: <T>(query: string, vars: Record<string, unknown>) => Promise<T>;
  }).graphql<{ search?: { nodes?: unknown[] } }>(
    `query($q:String!,$n:Int!){ search(query:$q, type:ISSUE, first:$n){
      nodes{ ... on Issue { id state updatedAt repository{ name } assignees(first:1){ nodes{ login } } } } } }`,
    { q, n: cap },
  );
  const items = mapOpenIssuesWithAssignees(res);
  return { items, capped: items.length >= cap };
}

/**
 * Issues and pull requests across the installation's repos that closed (a merge
 * counts) on or after `since`. ONE GraphQL request carrying two owner-scoped
 * searches, the same org:/user: qualifier as the open read above, `cap` results
 * each (default 100, the search API's page maximum). Each search names its kind
 * (is:issue / is:pr), as every other search in this file does.
 *
 * `complete` is false when either search matched more than it returned (or did
 * not say how many it matched): a caller about to claim "nothing closed" must
 * not make the claim then. Throws on error, so a failed read is never mistaken
 * for "nothing closed".
 *
 * ponytail: one page per search. An owner that closes more than 100 issues or
 * 100 pull requests in the window always reads as incomplete; page (as
 * listRecentPrs does) when that leaves real workspaces out.
 */
export async function listWorkspaceClosedItems(
  installationId: string | number,
  opts: { accountLogin: string; accountType: string; since: Date; cap?: number },
): Promise<{ items: IssueItem[]; complete: boolean }> {
  const cap = opts.cap ?? 100;
  const ownerQualifier = opts.accountType === "Organization"
    ? `org:${opts.accountLogin}`
    : `user:${opts.accountLogin}`;
  const closed = `is:closed closed:>=${opts.since.toISOString().slice(0, 10)} ${ownerQualifier}`;
  const octokit = await getInstallationOctokit(installationId);
  type Search = { issueCount?: number; nodes?: unknown[] };
  const res = await (octokit as unknown as {
    graphql: <T>(query: string, vars: Record<string, unknown>) => Promise<T>;
  }).graphql<{ issues?: Search; prs?: Search }>(
    `query($qi:String!,$qp:String!,$n:Int!){
      issues: search(query:$qi, type:ISSUE, first:$n){ issueCount nodes{ ... on Issue { id state updatedAt repository{ name } } } }
      prs: search(query:$qp, type:ISSUE, first:$n){ issueCount nodes{ ... on PullRequest { id state updatedAt repository{ name } } } }
    }`,
    { qi: `is:issue ${closed}`, qp: `is:pr ${closed}`, n: cap },
  );
  const searches = [res?.issues, res?.prs];
  return {
    items: searches.flatMap((search) => mapOpenIssuesWithAssignees({ search })),
    complete: searches.every((s) => typeof s?.issueCount === "number" && s.issueCount <= (s.nodes?.length ?? 0)),
  };
}
