/**
 * M11 from docs/code-review-2026-07-07.md: the Jira and Linear initiative
 * syncs read ONE page of issues (Jira returns about 100 per page, Linear caps
 * `first` at 250) and wrote the completion percentage over that subset as a
 * successful sync. A project above one page lost data silently.
 *
 * Contract: page until the API says there is nothing left, or until the
 * SYNC_ISSUE_CAP hard ceiling, and compute progress over every page read. A
 * failure on ANY page still leaves the initiative untouched (C8).
 *
 * Jira pages by token since Atlassian removed /rest/api/3/search (CHANGE-2046):
 * GET /rest/api/3/search/jql answers { issues, nextPageToken?, isLast } with no
 * startAt and no total, and the last page carries no nextPageToken.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../storage-scoped", () => ({
  updateInitiativeInWorkspace: vi.fn(async () => ({})),
  getInitiativeInWorkspace: vi.fn(async () => ({ status: "not_started" })),
}));
vi.mock("../../storage", () => ({ createAuditLog: vi.fn(async () => {}) }));

import { updateInitiativeInWorkspace } from "../../storage-scoped";
import { syncJiraInitiative, SYNC_ISSUE_CAP } from "./jira-sync";
import { syncLinearInitiative } from "./linear-sync";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function httpResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const jiraIssue = (key: string, category: "new" | "indeterminate" | "done") => ({
  id: key,
  key,
  fields: { summary: key, status: { name: category, statusCategory: { id: 1, key: category, name: category } } },
});

const linearIssue = (id: string, type: "backlog" | "started" | "completed") => ({
  id,
  identifier: id,
  title: id,
  state: { name: type, type },
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(updateInitiativeInWorkspace).mockClear();
});

describe("syncJiraInitiative pagination", () => {
  afterEach(() => {
    vi.restoreAllMocks(); // the console.warn spy in the cap test
  });

  const requestUrls = () => fetchMock.mock.calls.map((call) => new URL(String(call[0])));

  it("follows nextPageToken page by page and computes progress over all of them", async () => {
    // Three pages. The first token carries characters that only survive the
    // round trip when the sync URL-encodes it.
    fetchMock
      .mockResolvedValueOnce(
        httpResponse(200, { issues: [jiraIssue("P-1", "done"), jiraIssue("P-2", "new")], nextPageToken: "tok+2/a=", isLast: false }),
      )
      .mockResolvedValueOnce(httpResponse(200, { issues: [jiraIssue("P-3", "done")], nextPageToken: "tok-3", isLast: false }))
      .mockResolvedValueOnce(httpResponse(200, { issues: [jiraIssue("P-4", "new")], isLast: true }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const urls = requestUrls();
    expect(urls[0].pathname).toBe("/ex/jira/cloud-1/rest/api/3/search/jql");
    expect(urls[0].searchParams.get("jql")).toBe('project="PROJ"');
    expect(urls[0].searchParams.has("startAt")).toBe(false);
    expect(urls[0].searchParams.has("nextPageToken")).toBe(false);
    expect(urls[1].searchParams.get("nextPageToken")).toBe("tok+2/a=");
    expect(urls[2].searchParams.get("nextPageToken")).toBe("tok-3");
    expect(result.success).toBe(true);
    expect(result.issueStats).toMatchObject({ total: 4, completed: 2 });
    expect(result.progressPercentage).toBe(50);
  });

  it("asks for the status field on every page, search/jql returns bare ids otherwise", async () => {
    fetchMock
      .mockResolvedValueOnce(httpResponse(200, { issues: [jiraIssue("P-1", "done")], nextPageToken: "tok-2", isLast: false }))
      .mockResolvedValueOnce(httpResponse(200, { issues: [jiraIssue("P-2", "done")], isLast: true }));

    await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    const fieldsAsked = requestUrls().map((url) => (url.searchParams.get("fields") ?? "").split(","));
    expect(fieldsAsked).toHaveLength(2);
    for (const fields of fieldsAsked) expect(fields).toContain("status");
  });

  it("stops at SYNC_ISSUE_CAP with a warning when Jira keeps sending a next page token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let page = 0;
    fetchMock.mockImplementation(async () => {
      page++;
      const issues = Array.from({ length: 100 }, (_, i) => jiraIssue(`P-${page}-${i}`, "done"));
      return httpResponse(200, { issues, nextPageToken: `page-${page + 1}`, isLast: false });
    });

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    const pages = SYNC_ISSUE_CAP / 100;
    expect(result.success).toBe(true);
    expect(result.issueStats.total).toBe(SYNC_ISSUE_CAP);
    expect(fetchMock).toHaveBeenCalledTimes(pages);
    // The last request is for the last page under the cap, reached by token.
    expect(requestUrls()[pages - 1].searchParams.get("nextPageToken")).toBe(`page-${pages}`);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${SYNC_ISSUE_CAP}-issue cap`));
  });

  it("ends on an empty page even when Jira still sends a token", async () => {
    fetchMock
      .mockResolvedValueOnce(httpResponse(200, { issues: [jiraIssue("P-1", "done")], nextPageToken: "tok-2", isLast: false }))
      .mockResolvedValueOnce(httpResponse(200, { issues: [], nextPageToken: "tok-3", isLast: false }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.success).toBe(true);
    expect(result.issueStats).toMatchObject({ total: 1, completed: 1 });
  });

  it("a failure on page 2 still leaves the initiative untouched (C8 across pages)", async () => {
    fetchMock
      .mockResolvedValueOnce(httpResponse(200, { issues: [jiraIssue("P-1", "done")], nextPageToken: "tok-2", isLast: false }))
      .mockResolvedValueOnce(httpResponse(500, { message: "boom" }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/500/);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });
});

describe("syncLinearInitiative pagination", () => {
  const page = (nodes: unknown[], endCursor: string | null, hasNextPage: boolean) =>
    httpResponse(200, { data: { project: { issues: { nodes, pageInfo: { hasNextPage, endCursor } } } } });

  it("follows pageInfo.endCursor until hasNextPage is false and computes progress over all pages", async () => {
    fetchMock
      .mockResolvedValueOnce(page([linearIssue("L-1", "completed"), linearIssue("L-2", "backlog")], "cursor-1", true))
      .mockResolvedValueOnce(page([linearIssue("L-3", "completed")], null, false));

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(secondBody.variables).toMatchObject({ projectId: "proj-1", after: "cursor-1" });
    expect(result.success).toBe(true);
    expect(result.issueStats).toMatchObject({ total: 3, completed: 2 });
    expect(result.progressPercentage).toBe(67);
  });

  it("stops at SYNC_ISSUE_CAP when hasNextPage never turns false", async () => {
    let call = 0;
    fetchMock.mockImplementation(async () => {
      call++;
      const nodes = Array.from({ length: 250 }, (_, i) => linearIssue(`L-${call}-${i}`, "completed"));
      return page(nodes, `cursor-${call}`, true);
    });

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(true);
    expect(result.issueStats.total).toBe(SYNC_ISSUE_CAP);
    expect(fetchMock).toHaveBeenCalledTimes(SYNC_ISSUE_CAP / 250);
  });
});
