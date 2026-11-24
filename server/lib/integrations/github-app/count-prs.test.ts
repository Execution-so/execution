import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";

// Fake octokit instance whose .graphql we control — same seam as client.test.ts.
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

import { countWorkspacePrs, countMergedPrs, _resetTokenCacheForTests } from "./client";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-10T00:00:00.000Z"));
  fakeGraphql.mockReset();
  _resetTokenCacheForTests(); // mint a fresh token each test → the auth mock is exercised
});
afterEach(() => vi.useRealTimers());

describe("countWorkspacePrs", () => {
  it("builds an org-scoped 6-month PR search and returns issueCount", async () => {
    fakeGraphql.mockResolvedValueOnce({ search: { issueCount: 318 } });
    const n = await countWorkspacePrs("inst-1", { accountLogin: "acme", accountType: "Organization" });
    expect(n).toBe(318);
    // searchPrs passes the query via the `q` variable: graphql(queryStr, { q }). Assert on vars.q.
    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("org:acme");
    expect(vars.q).toContain("is:pr");
    expect(vars.q).toContain("created:>=2025-12-10"); // 6 months (182 days) before frozen now
    expect(vars.q).not.toContain("repo:"); // never repo-scoped
  });

  it("uses user: qualifier for a User account", async () => {
    fakeGraphql.mockResolvedValueOnce({ search: { issueCount: 12 } });
    await countWorkspacePrs("inst-1", { accountLogin: "octocat", accountType: "User" });
    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("user:octocat");
  });

  it("THROWS on a search error (H6 — caller maps the throw to neutral 'Connected', never '0 PRs')", async () => {
    fakeGraphql.mockRejectedValueOnce(new Error("rate limited"));
    await expect(countWorkspacePrs("inst-1", { accountLogin: "acme", accountType: "Organization" })).rejects.toThrow();
  });

  it("returns a genuine 0 (no error) as 0", async () => {
    fakeGraphql.mockResolvedValueOnce({ search: { issueCount: 0 } });
    expect(await countWorkspacePrs("inst-1", { accountLogin: "acme", accountType: "Organization" })).toBe(0);
  });
});

// F2 (2026-10-14): the daily github_prs_merged_7d signal shares the search with
// the onboarding count (R5); only the qualifiers differ.
describe("countMergedPrs", () => {
  it("searches PRs merged in the last 7 days under the owner qualifier", async () => {
    fakeGraphql.mockResolvedValueOnce({ search: { issueCount: 9 } });
    expect(await countMergedPrs("inst-1", { accountLogin: "acme", accountType: "Organization" })).toBe(9);
    const [, vars] = fakeGraphql.mock.calls[0] as [string, { q: string }];
    expect(vars.q).toContain("is:pr");
    expect(vars.q).toContain("is:merged");
    expect(vars.q).toContain("org:acme");
    expect(vars.q).toContain("merged:>=2026-06-03");
    expect(vars.q).not.toContain("created:");
  });

  it("THROWS on a search error so the ingest never writes a defaulted 0", async () => {
    fakeGraphql.mockRejectedValueOnce(new Error("Bad credentials"));
    await expect(countMergedPrs("inst-1", { accountLogin: "acme", accountType: "Organization" })).rejects.toThrow();
  });
});
