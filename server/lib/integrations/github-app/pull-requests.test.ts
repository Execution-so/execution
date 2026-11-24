import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

// Fake octokit instance whose .graphql we control, the same seam as count-prs.test.ts.
const fakeGraphql = vi.fn();
class FakeOctokit { graphql = fakeGraphql; request = vi.fn(); }
vi.mock("@octokit/auth-app", () => ({
  createAppAuth: vi.fn().mockReturnValue(vi.fn().mockResolvedValue({ token: "fake-token", expiresAt: new Date(Date.now() + 3600_000).toISOString() })),
}));
vi.mock("@octokit/rest", () => ({ Octokit: FakeOctokit }));

beforeAll(() => {
  process.env.GITHUB_APP_ID = "test-app-id";
  process.env.GITHUB_APP_PRIVATE_KEY = "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA0000\n-----END RSA PRIVATE KEY-----";
});

import { listRecentPrs, _resetTokenCacheForTests } from "./client";
import { buildSortPrompt, parseSuggestions } from "./pull-requests";

const ORG = { accountLogin: "acme", accountType: "Organization", since: new Date("2026-05-11T10:00:00.000Z") };

const node = (over: Record<string, unknown> = {}) => ({
  number: 7,
  title: "Speed up checkout",
  state: "OPEN",
  createdAt: "2026-06-01T08:00:00Z",
  updatedAt: "2026-06-02T09:00:00Z",
  mergedAt: null,
  headRefName: "feat/checkout",
  author: { login: "dana" },
  repository: { nameWithOwner: "acme/app" },
  ...over,
});
const page = (nodes: unknown[], next: string | null = null) => ({
  search: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes },
});

beforeEach(() => {
  fakeGraphql.mockReset();
  _resetTokenCacheForTests();
});

describe("listRecentPrs", () => {
  it("searches the owner's pull requests changed since the date, newest change first", async () => {
    fakeGraphql.mockResolvedValueOnce(page([]));
    await listRecentPrs("inst-1", ORG);
    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string; n: number; after: string | null }];
    expect(vars.q).toBe("is:pr org:acme updated:>=2026-05-11 sort:updated-desc");
    expect(vars.n).toBe(100);
    expect(vars.after).toBeNull();
  });

  it("uses the user: qualifier for a personal account", async () => {
    fakeGraphql.mockResolvedValueOnce(page([]));
    await listRecentPrs("inst-1", { ...ORG, accountLogin: "octocat", accountType: "User" });
    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("user:octocat");
    expect(vars.q).not.toContain("org:");
  });

  it("maps open, merged and closed pull requests, and skips nodes that are not pull requests", async () => {
    fakeGraphql.mockResolvedValueOnce(page([
      node(),
      node({ number: 8, state: "MERGED", mergedAt: "2026-06-03T10:00:00Z", author: null, headRefName: null }),
      node({ number: 9, state: "CLOSED" }),
      {}, // an issue: the PullRequest fragment selects nothing
      null,
    ]));
    const prs = await listRecentPrs("inst-1", ORG);
    expect(prs).toEqual([
      {
        repo: "acme/app", number: 7, title: "Speed up checkout", authorLogin: "dana", headBranch: "feat/checkout",
        state: "open", openedAt: "2026-06-01T08:00:00Z", mergedAt: null, lastActivityAt: "2026-06-02T09:00:00Z",
      },
      {
        repo: "acme/app", number: 8, title: "Speed up checkout", authorLogin: null, headBranch: null,
        state: "merged", openedAt: "2026-06-01T08:00:00Z", mergedAt: "2026-06-03T10:00:00Z", lastActivityAt: "2026-06-02T09:00:00Z",
      },
      expect.objectContaining({ number: 9, state: "closed", mergedAt: null }),
    ]);
  });

  it("follows the cursor to the last page", async () => {
    fakeGraphql
      .mockResolvedValueOnce(page([node({ number: 1 })], "cursor-1"))
      .mockResolvedValueOnce(page([node({ number: 2 })]));
    const prs = await listRecentPrs("inst-1", ORG);
    expect(prs.map((p) => p.number)).toEqual([1, 2]);
    expect(fakeGraphql).toHaveBeenCalledTimes(2);
    expect((fakeGraphql.mock.calls[1] as [string, { after: string }])[1].after).toBe("cursor-1");
  });

  it("stops after three pages however many GitHub has", async () => {
    fakeGraphql.mockImplementation(async () => page([node()], "more"));
    const prs = await listRecentPrs("inst-1", ORG);
    expect(fakeGraphql).toHaveBeenCalledTimes(3);
    expect(prs).toHaveLength(3);
  });

  it("throws when GitHub cannot be read, so a failure never reads as an empty list", async () => {
    fakeGraphql.mockRejectedValueOnce(new Error("Bad credentials"));
    await expect(listRecentPrs("inst-1", ORG)).rejects.toThrow("Bad credentials");
  });
});

describe("parseSuggestions", () => {
  const batch = [{ id: "pr-a" }, { id: "pr-b" }, { id: "pr-c" }];
  const candidates = [{ id: "kr-x" }, { id: "kr-y" }];

  it("reads list positions back into ids, through a markdown fence", () => {
    const text = '```json\n[{"pr": 1, "kr": 2, "confidence": 0.9}, {"pr": 3, "kr": 1, "confidence": 0.6}]\n```';
    expect(parseSuggestions(text, batch, candidates)).toEqual([
      { pullRequestId: "pr-a", keyResultId: "kr-y", confidence: 0.9 },
      { pullRequestId: "pr-c", keyResultId: "kr-x", confidence: 0.6 },
    ]);
  });

  it("drops everything that is not a position on the two lists", () => {
    const text = JSON.stringify([
      { pr: 0, kr: 1, confidence: 0.9 }, // positions start at 1
      { pr: -1, kr: 1, confidence: 0.9 },
      { pr: 4, kr: 1, confidence: 0.9 }, // past the end of the batch
      { pr: 1, kr: 3, confidence: 0.9 }, // past the end of the Key Results
      { pr: 1.5, kr: 1, confidence: 0.9 },
      { pr: "1", kr: 1, confidence: 0.9 },
      { pr: 1, kr: 1 }, // no confidence
      { pr: 1, kr: 1, confidence: 0.59 }, // under the bar
      { pr: 1, kr: 1, confidence: "high" },
      null,
      "pr-a",
      { pr: 2, kr: 2, confidence: 0.8 }, // the one good line
      { pr: 2, kr: 1, confidence: 0.99 }, // a second answer for the same pull request
    ]);
    expect(parseSuggestions(text, batch, candidates)).toEqual([
      { pullRequestId: "pr-b", keyResultId: "kr-y", confidence: 0.8 },
    ]);
  });

  it("answers nothing for text that is not a JSON array", () => {
    expect(parseSuggestions("I could not decide.", batch, candidates)).toEqual([]);
    expect(parseSuggestions('{"pr": 1, "kr": 1, "confidence": 0.9}', batch, candidates)).toEqual([]);
    expect(parseSuggestions('[{"pr": 1, "kr": 1, "confid', batch, candidates)).toEqual([]);
  });

  it("caps a confidence above 1", () => {
    expect(parseSuggestions('[{"pr": 1, "kr": 1, "confidence": 7}]', batch, candidates)[0].confidence).toBe(1);
  });
});

describe("buildSortPrompt", () => {
  it("numbers both lists from 1, the positions parseSuggestions reads back", () => {
    const prompt = buildSortPrompt(
      [
        { id: "kr-x", title: "Checkout conversion reaches 4%", planId: "p1", planName: "Q4" },
        { id: "kr-y", title: "Cut p95 latency to 300 ms", planId: "p1", planName: "Q4" },
      ],
      [
        { id: "pr-a", repo: "acme/app", title: "Speed up checkout", headBranch: "feat/checkout" },
        { id: "pr-b", repo: "acme/api", title: "Cache the catalog", headBranch: null },
      ],
    );
    expect(prompt).toContain("K1. Checkout conversion reaches 4% (plan: Q4)");
    expect(prompt).toContain("K2. Cut p95 latency to 300 ms (plan: Q4)");
    expect(prompt).toContain('P1. repo="acme/app" branch="feat/checkout" :: Speed up checkout');
    expect(prompt).toContain('P2. repo="acme/api" branch="unknown" :: Cache the catalog');
    // The model is never shown an id it could echo back.
    expect(prompt).not.toMatch(/kr-x|kr-y|pr-a|pr-b/);
  });
});
