import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../../storage", () => ({
  getIntegrationByType: vi.fn(),
}));

const fresh = vi.hoisted(() => ({
  getFreshCredentials: vi.fn(async (): Promise<{ access_token: string } | null> => ({ access_token: "tok" })),
}));
vi.mock("../../integrations/fresh-credentials", () => fresh);

import { searchJiraIssues } from "./search-jira-issues-handler";
import * as storage from "../../../storage";

const baseCtx = {
  workspaceId: "ws_1", userId: "u_1", userRole: "editor",
  conversationId: "c_1", auditActor: { userId: "u_1" },
} as const;

describe("searchJiraIssues", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => fetchSpy.mockRestore());

  it("returns unavailable when integration is not connected", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue(null);
    const result = await searchJiraIssues({ jql: "project = PROD" }, baseCtx as any);
    expect(result).toEqual({ status: "unavailable", reason: expect.stringContaining("Jira is not connected") });
  });

  it("returns unavailable when integration status is not active", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({ status: "error", credentials: "x", configuration: {} });
    const result = await searchJiraIssues({ jql: "project = PROD" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
  });

  it("returns ok with mapped issues on happy path", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x", siteUrl: "https://test.atlassian.net" },
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          issues: [
            {
              key: "PROD-1",
              fields: {
                summary: "Fix auth bug",
                status: { name: "In Progress" },
                assignee: { displayName: "Dana" },
                priority: { name: "High" },
                updated: "2026-05-15T00:00:00.000+0000",
              },
            },
          ],
          isLast: true,
        }),
        { status: 200 },
      ),
    );
    const result = await searchJiraIssues({ jql: "project = PROD" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data[0]).toMatchObject({
      key: "PROD-1", summary: "Fix auth bug", status: "In Progress",
      assigneeName: "Dana", priority: "High",
    });
  });

  // A Jira access token lasts an hour. Reading the stored one as it is made
  // every search fail with 401 until something else happened to renew it.
  it("searches with the renewed token, not the stored one", async () => {
    const integration = { status: "active", credentials: "encrypted", configuration: { cloudId: "cloud_x" } };
    (storage.getIntegrationByType as any).mockResolvedValue(integration);
    fresh.getFreshCredentials.mockResolvedValueOnce({ access_token: "renewed" });
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ issues: [], isLast: true }), { status: 200 }));
    await searchJiraIssues({ jql: "project = PROD" }, baseCtx as any);
    expect(fresh.getFreshCredentials).toHaveBeenCalledWith(integration);
    const headers = (fetchSpy.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer renewed");
  });

  it("asks for a reconnect, and calls nothing, when the token cannot be renewed", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fresh.getFreshCredentials.mockResolvedValueOnce(null);
    const result = await searchJiraIssues({ jql: "project = PROD" }, baseCtx as any);
    expect(result).toEqual({ status: "unavailable", reason: expect.stringContaining("Reconnect Jira") });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("searches GET /rest/api/3/search/jql (Atlassian removed /rest/api/3/search) and names the fields it maps", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ issues: [], isLast: true }), { status: 200 }));
    await searchJiraIssues({ jql: "project = PROD AND status = Blocked" }, baseCtx as any);
    const url = new URL(fetchSpy.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe("https://api.atlassian.com/ex/jira/cloud_x/rest/api/3/search/jql");
    expect(url.searchParams.get("jql")).toBe("project = PROD AND status = Blocked");
    // search/jql returns bare ids unless fields are asked for.
    expect(url.searchParams.get("fields")).toBe("summary,status,assignee,priority,updated");
    expect(url.searchParams.get("maxResults")).toBe("20");
  });

  it("hands Jira's 400 message to the model: search/jql rejects a JQL with no search restriction", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ errorMessages: ["Add a search restriction to the query."], errors: {} }), { status: 400 }),
    );
    const result = await searchJiraIssues({ jql: "ORDER BY updated DESC" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("Add a search restriction to the query.");
  });

  it("keeps the generic message for a 400 that carries no Jira message", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(new Response("Bad Request", { status: 400 }));
    const result = await searchJiraIssues({ jql: "x" }, baseCtx as any);
    expect(result).toEqual({ status: "unavailable", reason: expect.stringContaining("400") });
  });

  it("maps Jira 401 to unavailable with reconnect prompt", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));
    const result = await searchJiraIssues({ jql: "x" }, baseCtx as any);
    expect(result).toEqual({
      status: "unavailable",
      reason: expect.stringContaining("Reconnect"),
    });
  });

  it("maps Jira 403 to unavailable with scopes prompt", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(new Response("Forbidden", { status: 403 }));
    const result = await searchJiraIssues({ jql: "x" }, baseCtx as any);
    expect(result).toEqual({
      status: "unavailable",
      reason: expect.stringContaining("scopes"),
    });
  });

  it("maps Jira 429 to unavailable with rate limit message", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }));
    const result = await searchJiraIssues({ jql: "x" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
  });

  it("maps Jira 200 + errorMessages (bad JQL) to unavailable with the error", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ errorMessages: ["bad jql syntax"] }), { status: 200 }),
    );
    const result = await searchJiraIssues({ jql: "bad jql" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("bad jql");
  });

  it("clamps limit to max 50", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted",
      configuration: { cloudId: "cloud_x" },
    });
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ issues: [] }), { status: 200 }));
    await searchJiraIssues({ jql: "x", limit: 999 }, baseCtx as any);
    const url = fetchSpy.mock.calls[0][0] as string;
    expect(url).toContain("maxResults=50");
  });
});
