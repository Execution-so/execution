import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// getJiraCredentials reads getIntegrationByType (storage, with a cloudId in
// configuration) + decryptCredentials/tokenNeedsRefresh (oauth-helpers).
// countJiraIssues then calls fetchJiraProjects (one fetch) AND the
// approximate-count endpoint (a second fetch). vi.hoisted so the mock fn
// exists before vi.mock hoists.
const { getIntegrationByType } = vi.hoisted(() => ({ getIntegrationByType: vi.fn() }));
vi.mock("../../storage", () => ({
  getIntegrationByType,
  updateIntegration: vi.fn(),
  updateInitiative: vi.fn(),
}));
vi.mock("./oauth-helpers", () => ({
  decryptCredentials: () => ({ access_token: "tok" }),
  tokenNeedsRefresh: () => false,
  refreshAccessToken: vi.fn(),
  encryptCredentials: vi.fn(),
}));

import { countJiraIssues, listJiraIssues } from "./jira-sync";

// Atlassian's unbounded JQL, which search/jql and approximate-count reject:
// an empty query, or one that is nothing but ORDER BY.
const isBounded = (jql: string) => jql.trim() !== "" && !/^\s*order\s+by\b/i.test(jql);

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const fetchCalls = () => (global.fetch as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit][];

const originalFetch = global.fetch;
beforeEach(() => {
  vi.clearAllMocks();
  getIntegrationByType.mockResolvedValue({
    id: "int-1",
    status: "active", substrate: "native",
    credentials: "enc",
    configuration: { cloudId: "cloud-1" },
  });
});
afterEach(() => {
  global.fetch = originalFetch;
});

describe("countJiraIssues", () => {
  it("returns the approximate issue count + project count", async () => {
    global.fetch = vi
      .fn()
      // 1) fetchJiraProjects → /project/search
      .mockResolvedValueOnce(ok({ values: [{ id: "1", key: "ENG", name: "Engineering" }, { id: "2", key: "OPS", name: "Ops" }] }))
      // 2) POST /search/approximate-count
      .mockResolvedValueOnce(ok({ count: 873 })) as any;

    const result = await countJiraIssues("ws-1");
    expect(result).toEqual({ issues: 873, projects: 2 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("counts with POST search/approximate-count and a bounded JQL (shape guard: the removed /search?maxResults=0 total trick must not come back)", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(ok({ values: [] }))
      .mockResolvedValueOnce(ok({ count: 0 })) as any;

    await countJiraIssues("ws-1");
    // Second call is the count.
    const [countUrl, init] = fetchCalls()[1];
    expect(countUrl).toBe("https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/search/approximate-count");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body)).toEqual(["jql"]);
    expect(isBounded(body.jql)).toBe(true);
  });

  it("honest zero: a 200 with count:0 returns 0 issues (genuine empty site)", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(ok({ values: [{ id: "1", key: "ENG", name: "Engineering" }] }))
      .mockResolvedValueOnce(ok({ count: 0 })) as any;

    const result = await countJiraIssues("ws-1");
    expect(result).toEqual({ issues: 0, projects: 1 });
  });

  it("non-2xx count (e.g. 429) REJECTS, so the sampler degrades to 'Connected', NOT a dishonest '0'", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(ok({ values: [{ id: "1", key: "ENG", name: "Engineering" }] }))
      .mockResolvedValueOnce({ ok: false, status: 429, text: async () => "rate limited" }) as any;

    await expect(countJiraIssues("ws-1")).rejects.toThrow("Jira count failed: 429");
  });

  it("a 200 without a count REJECTS too: an unexpected body is not an empty site", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(ok({ values: [{ id: "1", key: "ENG", name: "Engineering" }] }))
      .mockResolvedValueOnce(ok({ total: 873 })) as any;

    await expect(countJiraIssues("ws-1")).rejects.toThrow("Jira count failed");
  });

  it("returns zeros when no credentials are available", async () => {
    getIntegrationByType.mockResolvedValue(null);
    global.fetch = vi.fn() as any;
    const result = await countJiraIssues("ws-1");
    expect(result).toEqual({ issues: 0, projects: 0 });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe("listJiraIssues", () => {
  const issue = {
    id: "10001",
    key: "AB-1",
    fields: {
      assignee: { displayName: "Sam" },
      status: { statusCategory: { key: "indeterminate" } },
      updated: "2026-06-10T00:00:00.000+0000",
      project: { id: "pj1" },
      resolution: null,
    },
  };

  it("reads one page of search/jql: bounded JQL, newest first, the fields it maps, maxResults = cap", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(ok({ issues: [issue], nextPageToken: "tok-2", isLast: false })) as any;

    const result = await listJiraIssues("ws-1", { cap: 25 });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const url = new URL(fetchCalls()[0][0]);
    expect(url.pathname).toBe("/ex/jira/cloud-1/rest/api/3/search/jql");
    const jql = url.searchParams.get("jql") ?? "";
    expect(isBounded(jql)).toBe(true);
    expect(jql).toMatch(/ ORDER BY updated DESC$/);
    expect(url.searchParams.get("maxResults")).toBe("25");
    // search/jql returns bare ids unless fields are asked for.
    expect((url.searchParams.get("fields") ?? "").split(",").sort()).toEqual(["assignee", "project", "resolution", "status", "updated"]);
    expect(result.items).toEqual([
      { id: "10001", assignee: "Sam", state: "indeterminate", closedOrMerged: false, updatedAt: "2026-06-10T00:00:00.000+0000", projectId: "pj1", projectName: null },
    ]);
    expect(result.capped).toBe(false);
  });

  it("a non-2xx response REJECTS, it is never an empty list", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 400, text: async () => "unbounded" }) as any;

    await expect(listJiraIssues("ws-1")).rejects.toThrow("Jira list failed: 400");
  });
});

// F2 (2026-10-14, backlog tech debt): a Composio row shares integrationType
// "jira" with the native one; its credentials are not a native token.
describe("jira native credentials", () => {
  it("treats a substrate=composio row as not connected: no fetch, nothing counted", async () => {
    getIntegrationByType.mockResolvedValue({ id: "int-2", status: "active", substrate: "composio", credentials: "enc", configuration: { cloudId: "cloud-1" } });
    global.fetch = vi.fn() as any;
    await countJiraIssues("ws-1");
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
