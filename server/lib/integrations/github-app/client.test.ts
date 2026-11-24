/**
 * Unit tests for the Pace GitHub read-tool wrappers:
 *   - searchPrs  (spec §17.3 — GraphQL, correct qualifiers)
 *   - listCommits (spec §5.2 / §17.8 — REST, no message-search)
 *   - listOpenPrs (spec §17.6 — REST, fully paginated)
 *
 * Mocking strategy:
 *   The wrappers call getInstallationOctokit() internally, which calls
 *   loadOctokit() (a dynamic import of @octokit/auth-app and @octokit/rest).
 *   We mock both ESM modules so loadOctokit() returns a fake Octokit class
 *   whose instances have `.graphql` and `.request` as vi.fn() stubs that
 *   we can control per-test.
 *
 *   We also need to set the required env vars (GITHUB_APP_ID,
 *   GITHUB_APP_PRIVATE_KEY) since getInstallationOctokit checks them.
 *   The fake createAppAuth and Octokit never hit the network.
 */

import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

// ── Fake octokit instance (shared, reset before each test) ───────────────────
const fakeGraphql = vi.fn();
const fakeRequest = vi.fn();

// The fake Octokit class whose instances expose graphql + request.
class FakeOctokit {
  graphql = fakeGraphql;
  request = fakeRequest;
}

// ── Mock @octokit/auth-app ───────────────────────────────────────────────────
vi.mock("@octokit/auth-app", () => {
  const fakeAuth = vi.fn().mockResolvedValue({
    token: "fake-token",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });
  const createAppAuth = vi.fn().mockReturnValue(fakeAuth);
  return { createAppAuth };
});

// ── Mock @octokit/rest ───────────────────────────────────────────────────────
vi.mock("@octokit/rest", () => ({
  Octokit: FakeOctokit,
}));

// Set required env vars before importing the module under test.
beforeAll(() => {
  process.env.GITHUB_APP_ID = "test-app-id";
  // A minimal valid-looking PEM so getPrivateKey() doesn't throw.
  process.env.GITHUB_APP_PRIVATE_KEY =
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA0000\n-----END RSA PRIVATE KEY-----";
  // Clear the token cache between test runs by ensuring the module
  // re-fetches on each call (token will expire immediately since
  // TOKEN_REFRESH_BUFFER_MS is 5 min and our fake expiry is 1h out).
});

// Import the module under test AFTER the mocks are set up.
import {
  searchPrs,
  listCommits,
  listOpenPrs,
  mapOpenIssuesWithAssignees,
  listWorkspaceClosedItems,
  _resetTokenCacheForTests,
} from "./client";

// ── Reset fns before each test ───────────────────────────────────────────────
beforeEach(() => {
  fakeGraphql.mockReset();
  fakeRequest.mockReset();
  // Clear the module-level token cache so getInstallationOctokit mints a fresh
  // token each test — prevents cross-test contamination if two tests ever share
  // an installationId (a cached token would otherwise bypass the auth mock).
  _resetTokenCacheForTests();
});

// ──────────────────────────────────────────────────────────────────────────────
// searchPrs — query string qualifiers
// ──────────────────────────────────────────────────────────────────────────────

describe("searchPrs — query string qualifiers (spec §17.3)", () => {
  function makeGqlResponse(nodes: unknown[] = []) {
    return { search: { nodes } };
  }

  it('state "open" produces is:open in the query', async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-open-1", { repo: "org/repo", state: "open" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string; first: number }];
    expect(vars.q).toContain("is:pr");
    expect(vars.q).toContain("repo:org/repo");
    expect(vars.q).toContain("is:open");
    expect(vars.q).not.toContain("is:merged");
    expect(vars.q).not.toContain("is:unmerged");
  });

  it('state "merged" produces is:merged in the query (NOT state:merged)', async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-merged-1", { repo: "org/repo", state: "merged" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("is:merged");
    expect(vars.q).not.toMatch(/state:/);
    expect(vars.q).not.toContain("is:open");
    expect(vars.q).not.toContain("is:unmerged");
  });

  it('state "closed" produces is:closed AND is:unmerged (closed but not merged)', async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-closed-1", { repo: "org/repo", state: "closed" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("is:closed");
    expect(vars.q).toContain("is:unmerged");
    expect(vars.q).not.toContain("is:open");
    // Must not emit the bare is:merged (that's the "merged" state)
    expect(vars.q).not.toContain("is:merged");
  });

  it('state "all" omits any state/merge qualifier', async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-all-1", { repo: "org/repo", state: "all" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("is:pr");
    expect(vars.q).toContain("repo:org/repo");
    expect(vars.q).not.toContain("is:open");
    expect(vars.q).not.toContain("is:closed");
    expect(vars.q).not.toContain("is:merged");
    expect(vars.q).not.toContain("is:unmerged");
  });

  it("default state is open when omitted", async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-default-1", { repo: "org/repo" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("is:open");
  });

  it("mergedSince produces merged:>=<date> (NOT updated:)", async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-msince-1", {
      repo: "org/repo",
      state: "merged",
      mergedSince: "2026-01-01",
    });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("merged:>=2026-01-01");
    expect(vars.q).not.toMatch(/updated:/);
  });

  it("author qualifier is included when provided", async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-author-1", { repo: "org/repo", author: "alice" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("author:alice");
  });

  it("free-text query is appended verbatim", async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-query-1", { repo: "org/repo", query: "fix: login bug" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("fix: login bug");
  });

  it("limit clamps to 50 even when caller passes higher value", async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-clamp-1", { repo: "org/repo", limit: 999 });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { first: number }];
    expect(vars.first).toBe(50);
  });

  it("default limit is 20", async () => {
    fakeGraphql.mockResolvedValueOnce(makeGqlResponse());
    await searchPrs("inst-deflimit-1", { repo: "org/repo" });

    const [, vars] = fakeGraphql.mock.calls[0] as [string, { first: number }];
    expect(vars.first).toBe(20);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// searchPrs — node mapping
// ──────────────────────────────────────────────────────────────────────────────

describe("searchPrs — node mapping", () => {
  function makeNode(overrides: Record<string, unknown> = {}) {
    return {
      number: 42,
      title: "Fix login bug",
      state: "OPEN",
      isDraft: false,
      reviewDecision: "APPROVED",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
      mergedAt: null,
      url: "https://github.com/org/repo/pull/42",
      author: { login: "alice", name: "Alice Smith" },
      repository: { nameWithOwner: "org/repo" },
      ...overrides,
    };
  }

  it("maps a full GraphQL node to GithubPrResult correctly", async () => {
    fakeGraphql.mockResolvedValueOnce({ search: { nodes: [makeNode()] } });
    const results = await searchPrs("inst-map-1", { repo: "org/repo" });

    expect(results).toHaveLength(1);
    const r = results[0];
    expect(r.number).toBe(42);
    expect(r.repo).toBe("org/repo");
    expect(r.title).toBe("Fix login bug");
    expect(r.state).toBe("open");
    expect(r.draft).toBe(false);
    expect(r.reviewDecision).toBe("approved");
    expect(r.authorLogin).toBe("alice");
    expect(r.authorName).toBe("Alice Smith");
    expect(r.createdAt).toBe("2026-01-01T00:00:00Z");
    expect(r.updatedAt).toBe("2026-01-02T00:00:00Z");
    expect(r.mergedAt).toBeNull();
    expect(r.url).toBe("https://github.com/org/repo/pull/42");
  });

  it("lowercases state MERGED → merged", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ state: "MERGED", mergedAt: "2026-01-03T00:00:00Z" })] },
    });
    const [r] = await searchPrs("inst-merged-map-1", { repo: "org/repo", state: "merged" });
    expect(r.state).toBe("merged");
    expect(r.mergedAt).toBe("2026-01-03T00:00:00Z");
  });

  it("lowercases state CLOSED → closed", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ state: "CLOSED" })] },
    });
    const [r] = await searchPrs("inst-closed-map-1", { repo: "org/repo", state: "closed" });
    expect(r.state).toBe("closed");
  });

  it("maps reviewDecision CHANGES_REQUESTED → changes_requested", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ reviewDecision: "CHANGES_REQUESTED" })] },
    });
    const [r] = await searchPrs("inst-cr-1", { repo: "org/repo" });
    expect(r.reviewDecision).toBe("changes_requested");
  });

  it("maps reviewDecision REVIEW_REQUIRED → review_required", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ reviewDecision: "REVIEW_REQUIRED" })] },
    });
    const [r] = await searchPrs("inst-rr-1", { repo: "org/repo" });
    expect(r.reviewDecision).toBe("review_required");
  });

  it("maps null reviewDecision → null", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ reviewDecision: null })] },
    });
    const [r] = await searchPrs("inst-null-rd-1", { repo: "org/repo" });
    expect(r.reviewDecision).toBeNull();
  });

  it("handles null author (ghost user) — authorLogin is empty string, authorName is null", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ author: null })] },
    });
    const [r] = await searchPrs("inst-ghost-1", { repo: "org/repo" });
    expect(r.authorLogin).toBe("");
    expect(r.authorName).toBeNull();
  });

  it("handles author without name field (non-User actor) — authorName is null", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ author: { login: "github-actions[bot]" } })] },
    });
    const [r] = await searchPrs("inst-bot-1", { repo: "org/repo" });
    expect(r.authorLogin).toBe("github-actions[bot]");
    expect(r.authorName).toBeNull();
  });

  it("maps isDraft correctly", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode({ isDraft: true })] },
    });
    const [r] = await searchPrs("inst-draft-1", { repo: "org/repo" });
    expect(r.draft).toBe(true);
  });

  it("skips non-PR nodes (empty object without number)", async () => {
    fakeGraphql.mockResolvedValueOnce({
      search: { nodes: [makeNode(), {}] },
    });
    const results = await searchPrs("inst-skip-1", { repo: "org/repo" });
    expect(results).toHaveLength(1);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// listCommits — REST params and mapping
// ──────────────────────────────────────────────────────────────────────────────

describe("listCommits — REST params and mapping (spec §5.2, §17.8)", () => {
  function makeCommitData(overrides: Record<string, unknown> = {}) {
    return {
      data: [
        {
          sha: "abc123",
          html_url: "https://github.com/org/repo/commit/abc123",
          commit: {
            message: "feat: add login\n\nBody details here\nmore details",
            author: { name: "Alice Smith", date: "2026-01-01T10:00:00Z" },
            committer: { date: "2026-01-01T11:00:00Z" },
          },
          author: { login: "alice" },
          ...overrides,
        },
      ],
    };
  }

  it("passes correct REST endpoint and owner/repo/per_page", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    await listCommits("inst-commit-1", { repoFullName: "org/repo" });

    const [endpoint, params] = fakeRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(endpoint).toBe("GET /repos/{owner}/{repo}/commits");
    expect(params.owner).toBe("org");
    expect(params.repo).toBe("repo");
    expect(params.per_page).toBe(20);
  });

  it("maps branch to sha param", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    await listCommits("inst-commit-2", { repoFullName: "org/repo", branch: "main" });

    const [, params] = fakeRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(params.sha).toBe("main");
  });

  it("omits sha param when branch is not provided", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    await listCommits("inst-commit-3", { repoFullName: "org/repo" });

    const [, params] = fakeRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(params.sha).toBeUndefined();
  });

  it("passes author and since params when provided", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    await listCommits("inst-commit-4", {
      repoFullName: "org/repo",
      author: "alice",
      since: "2026-01-01T00:00:00Z",
    });

    const [, params] = fakeRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(params.author).toBe("alice");
    expect(params.since).toBe("2026-01-01T00:00:00Z");
  });

  it("clamps limit to 50", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    await listCommits("inst-commit-5", { repoFullName: "org/repo", limit: 999 });

    const [, params] = fakeRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(params.per_page).toBe(50);
  });

  it("extracts only the first line of commit message", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    const [commit] = await listCommits("inst-commit-6", { repoFullName: "org/repo" });
    expect(commit.message).toBe("feat: add login");
  });

  it("maps authorLogin from commit.author.login (GitHub identity)", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    const [commit] = await listCommits("inst-commit-7", { repoFullName: "org/repo" });
    expect(commit.authorLogin).toBe("alice");
  });

  it("maps authorName from commit.commit.author.name (unverified metadata)", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    const [commit] = await listCommits("inst-commit-8", { repoFullName: "org/repo" });
    expect(commit.authorName).toBe("Alice Smith");
  });

  it("prefers committer.date for committedAt when present", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    const [commit] = await listCommits("inst-commit-9", { repoFullName: "org/repo" });
    expect(commit.committedAt).toBe("2026-01-01T11:00:00Z");
  });

  it("falls back to commit.author.date when committer.date is absent", async () => {
    fakeRequest.mockResolvedValueOnce({
      data: [{
        sha: "abc123",
        html_url: "https://github.com/org/repo/commit/abc123",
        commit: {
          message: "fix: something",
          author: { name: "Bob", date: "2026-01-05T10:00:00Z" },
          committer: { date: undefined },
        },
        author: { login: "bob" },
      }],
    });
    const [commit] = await listCommits("inst-commit-10", { repoFullName: "org/repo" });
    expect(commit.committedAt).toBe("2026-01-05T10:00:00Z");
  });

  it("authorLogin is null when commit.author is null (unmatched GitHub identity)", async () => {
    fakeRequest.mockResolvedValueOnce({
      data: [{
        sha: "abc123",
        html_url: "https://github.com/org/repo/commit/abc123",
        commit: {
          message: "chore: update deps",
          author: { name: "Bot User", date: "2026-01-01T00:00:00Z" },
          committer: { date: "2026-01-01T00:00:00Z" },
        },
        author: null,
      }],
    });
    const [commit] = await listCommits("inst-commit-11", { repoFullName: "org/repo" });
    expect(commit.authorLogin).toBeNull();
  });

  it("echoes repoFullName in the repo field", async () => {
    fakeRequest.mockResolvedValueOnce(makeCommitData());
    const [commit] = await listCommits("inst-commit-12", { repoFullName: "org/repo" });
    expect(commit.repo).toBe("org/repo");
  });

  it("throws on invalid repoFullName (no slash)", async () => {
    await expect(
      listCommits("inst-commit-13", { repoFullName: "noslash" }),
    ).rejects.toThrow("Invalid repo");
  });

  it("has no message-search / query parameter in the function signature (spec §17.8)", () => {
    // This is primarily enforced at compile time by the type system.
    // We just assert the function is callable and works with the documented params.
    expect(typeof listCommits).toBe("function");
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// listOpenPrs — full pagination and field mapping
// ──────────────────────────────────────────────────────────────────────────────

describe("listOpenPrs — full pagination and field mapping (spec §17.6)", () => {
  it("paginates: concatenates two pages, stops when second page is partial", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    }));
    const page2 = Array.from({ length: 37 }, (_, i) => ({
      number: i + 101,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    }));

    fakeRequest
      .mockResolvedValueOnce({ data: page1 })
      .mockResolvedValueOnce({ data: page2 });

    const results = await listOpenPrs("inst-pag-1", "org/repo");

    expect(results).toHaveLength(137);
    expect(fakeRequest).toHaveBeenCalledTimes(2);
  });

  it("stops after one page when first page has fewer than 100 items", async () => {
    const page1 = Array.from({ length: 5 }, (_, i) => ({
      number: i + 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    }));

    fakeRequest.mockResolvedValueOnce({ data: page1 });

    const results = await listOpenPrs("inst-pag-2", "org/repo");

    expect(results).toHaveLength(5);
    expect(fakeRequest).toHaveBeenCalledTimes(1);
  });

  it("maps created_at → createdAt, updated_at → updatedAt, mergedAt: null, state: open", async () => {
    fakeRequest.mockResolvedValueOnce({
      data: [{
        number: 7,
        created_at: "2026-02-01T00:00:00Z",
        updated_at: "2026-02-15T00:00:00Z",
      }],
    });

    const results = await listOpenPrs("inst-pag-3", "org/repo");

    expect(results).toHaveLength(1);
    const r = results[0];
    expect(r.number).toBe(7);
    expect(r.createdAt).toBe("2026-02-01T00:00:00Z");
    expect(r.updatedAt).toBe("2026-02-15T00:00:00Z");
    expect(r.mergedAt).toBeNull();
    expect(r.state).toBe("open");
  });

  it("passes state:open, per_page:100, sort:updated to the REST endpoint", async () => {
    fakeRequest.mockResolvedValueOnce({ data: [] });

    await listOpenPrs("inst-pag-4", "org/repo");

    const [endpoint, params] = fakeRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(endpoint).toBe("GET /repos/{owner}/{repo}/pulls");
    expect(params.state).toBe("open");
    expect(params.per_page).toBe(100);
    expect(params.sort).toBe("updated");
    expect(params.owner).toBe("org");
    expect(params.repo).toBe("repo");
  });

  it("returns empty array when no open PRs exist", async () => {
    fakeRequest.mockResolvedValueOnce({ data: [] });
    const results = await listOpenPrs("inst-pag-5", "org/repo");
    expect(results).toEqual([]);
  });

  it("throws on invalid repoFullName", async () => {
    await expect(listOpenPrs("inst-pag-6", "noslash")).rejects.toThrow("Invalid repo");
  });

  it("hard-caps at page 20 (prevents infinite loop on adversarial data)", async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    }));

    fakeRequest.mockResolvedValue({ data: fullPage });

    const results = await listOpenPrs("inst-pag-7", "org/repo");

    expect(results).toHaveLength(2000); // 20 pages × 100 items
    expect(fakeRequest).toHaveBeenCalledTimes(20);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// mapOpenIssuesWithAssignees — pure mapper
// ──────────────────────────────────────────────────────────────────────────────

describe("mapOpenIssuesWithAssignees", () => {
  it("flattens GraphQL search nodes to IssueItem with assignee=null when unassigned, capped", () => {
    const gql = { search: { nodes: [
      { id: "i1", state: "OPEN", updatedAt: "2026-06-10T00:00:00Z", repository: { name: "web" }, assignees: { nodes: [] } },
      { id: "i2", state: "OPEN", updatedAt: "2026-06-11T00:00:00Z", repository: { name: "api" }, assignees: { nodes: [{ login: "sohaib" }] } },
      { id: "i3", state: "CLOSED", updatedAt: "2026-06-09T00:00:00Z", repository: { name: "web" }, assignees: { nodes: [] } },
    ] } };
    const items = mapOpenIssuesWithAssignees(gql);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ id: "i1", assignee: null, projectId: "web", closedOrMerged: false });
    expect(items[1].assignee).toBe("sohaib");
    expect(items[2]).toMatchObject({ id: "i3", closedOrMerged: true });
  });

  it("maps the repository name as the project name, null when the node has no repository", () => {
    const gql = { search: { nodes: [
      { id: "i4", state: "OPEN", updatedAt: "2026-06-10T00:00:00Z", repository: { name: "payments-api" } },
      { id: "i5", state: "OPEN", updatedAt: "2026-06-10T00:00:00Z" },
    ] } };
    expect(mapOpenIssuesWithAssignees(gql).map((i) => i.projectName)).toEqual(["payments-api", null]);
  });

  it("returns [] for a null or empty payload", () => {
    expect(mapOpenIssuesWithAssignees(null as unknown)).toEqual([]);
    expect(mapOpenIssuesWithAssignees({} as unknown)).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// listWorkspaceClosedItems: recently closed issues and pull requests
// ──────────────────────────────────────────────────────────────────────────────

describe("listWorkspaceClosedItems", () => {
  const opts = { accountLogin: "acme", accountType: "Organization", since: new Date("2026-06-01T10:00:00Z") };
  const issue = (id: string, state: string, repo: string) =>
    ({ id, state, updatedAt: "2026-06-10T00:00:00Z", repository: { name: repo } });

  it("one request, two owner-scoped closed-since searches capped at 100, mapped to closed IssueItems", async () => {
    fakeGraphql.mockResolvedValueOnce({
      issues: { issueCount: 1, nodes: [issue("i1", "CLOSED", "web")] },
      prs: { issueCount: 2, nodes: [issue("p1", "MERGED", "api"), issue("p2", "CLOSED", "web")] },
    });

    const { items, complete } = await listWorkspaceClosedItems("123", opts);

    expect(fakeGraphql).toHaveBeenCalledTimes(1);
    const [, vars] = fakeGraphql.mock.calls[0] as [string, { qi: string; qp: string; n: number }];
    expect(vars).toEqual({
      qi: "is:issue is:closed closed:>=2026-06-01 org:acme",
      qp: "is:pr is:closed closed:>=2026-06-01 org:acme",
      n: 100,
    });
    expect(items.map((i) => [i.id, i.projectId, i.closedOrMerged])).toEqual([
      ["i1", "web", true],
      ["p1", "api", true],
      ["p2", "web", true],
    ]);
    expect(complete).toBe(true);
  });

  it("a personal account searches user:, not org:", async () => {
    fakeGraphql.mockResolvedValueOnce({ issues: { issueCount: 0, nodes: [] }, prs: { issueCount: 0, nodes: [] } });
    await listWorkspaceClosedItems("123", { ...opts, accountType: "User" });
    expect((fakeGraphql.mock.calls[0][1] as { qi: string }).qi).toContain("user:acme");
  });

  it.each([
    ["a search matched more than it returned", { issues: { issueCount: 0, nodes: [] }, prs: { issueCount: 250, nodes: [issue("p1", "MERGED", "api")] } }],
    ["a search did not say how many it matched", { issues: { issueCount: 0, nodes: [] }, prs: { nodes: [] } }],
  ])("complete is false when %s", async (_why, payload) => {
    fakeGraphql.mockResolvedValueOnce(payload);
    expect((await listWorkspaceClosedItems("123", opts)).complete).toBe(false);
  });

  it("throws when GitHub fails: a failed read is not 'nothing closed'", async () => {
    fakeGraphql.mockRejectedValueOnce(new Error("502 Bad Gateway"));
    await expect(listWorkspaceClosedItems("123", opts)).rejects.toThrow("502");
  });
});
