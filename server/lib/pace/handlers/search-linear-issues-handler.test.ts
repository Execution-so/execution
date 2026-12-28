import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../../storage", () => ({
  getIntegrationByType: vi.fn(),
}));

const fresh = vi.hoisted(() => ({
  getFreshCredentials: vi.fn(async (): Promise<{ access_token: string } | null> => ({ access_token: "tok" })),
}));
vi.mock("../../integrations/fresh-credentials", () => fresh);

import { searchLinearIssues } from "./search-linear-issues-handler";
import * as storage from "../../../storage";

const baseCtx = {
  workspaceId: "ws_1", userId: "u_1", userRole: "editor",
  conversationId: "c_1", auditActor: { userId: "u_1" },
} as const;

describe("searchLinearIssues", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => fetchSpy.mockRestore());

  describe("explicit issue lists", () => {
    beforeEach(() => {
      vi.mocked(storage.getIntegrationByType).mockResolvedValue({ status: "active" } as any);
    });

    function reply(ids: string[], hasNextPage = false) {
      const nodes = ids.map(identifier => ({ id: identifier, identifier, title: identifier }));
      fetchSpy.mockResolvedValueOnce(Response.json({
        data: { issues: { nodes, pageInfo: { hasNextPage } } },
      }));
    }

    it("looks up all three WEB issues in one request and keeps the requested order", async () => {
      reply(["WEB-3", "WEB-2", "WEB-1"]);
      const result = await searchLinearIssues({
        query: "WEB-1 WEB-2 WEB-3", filter: { teamId: "t", state: "started" },
      }, baseCtx);
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.map(row => row.identifier)).toEqual(["WEB-1", "WEB-2", "WEB-3"]);
      expect(result.truncation).toBeUndefined();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const { query, variables } = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(query).toContain("issues(");
      expect(query).toContain("hasNextPage");
      expect(variables).not.toHaveProperty("term");
      expect(variables.filter.and).toContainEqual({
        team: { id: { eq: "t" } }, state: { type: { eq: "started" } },
      });
    });

    it("pairs each team with its own numbers, deduplicates and reports only exact matches", async () => {
      reply(["WEB-10", "OPS-2", "WEB-1"]);
      const result = await searchLinearIssues({ query: "web-1, OPS-2, WEB-1 and WEB-4" }, baseCtx);
      expect(result).toMatchObject({
        status: "ok", data: [{ identifier: "WEB-1" }, { identifier: "OPS-2" }],
        unmatchedIdentifiers: ["WEB-4"],
      });
      const { variables } = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(variables.filter.or).toEqual([
        { team: { key: { eq: "WEB" } }, number: { in: [1, 4] } },
        { team: { key: { eq: "OPS" } }, number: { in: [2] } },
      ]);
    });

    it("distinguishes an output limit from an identifier that did not match", async () => {
      reply(["WEB-2", "WEB-1"]);
      const result = await searchLinearIssues({ query: "WEB-1,WEB-2", limit: 1 }, baseCtx);
      expect(result).toMatchObject({ status: "ok", data: [{ identifier: "WEB-1" }], truncation: { returned: 1 } });
      expect(result).not.toHaveProperty("unmatchedIdentifiers");
    });

    it("returns a full explicit batch even when it exceeds the default text search limit", async () => {
      const ids = Array.from({ length: 50 }, (_, i) => `T-${i + 1}`);
      reply(ids);
      const result = await searchLinearIssues({ query: ids.join(" ") }, baseCtx);
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.map(row => row.identifier)).toEqual(ids);
      expect(result.truncation).toBeUndefined();
    });

    it("does not claim a missing issue when Linear returns an incomplete page", async () => {
      reply(["WEB-1"], true);
      const result = await searchLinearIssues({ query: "WEB-1 WEB-2" }, baseCtx);
      expect(result).toMatchObject({ status: "ok", truncation: { returned: 1 } });
      expect(result).not.toHaveProperty("unmatchedIdentifiers");
    });

    it("fails closed on an incomplete GraphQL response", async () => {
      fetchSpy.mockResolvedValueOnce(Response.json({ data: { issues: null } }));
      expect(await searchLinearIssues({ query: "WEB-1 WEB-2" }, baseCtx)).toMatchObject({ status: "unavailable" });
    });

    it("keeps rate limits distinct from no matching identifiers", async () => {
      fetchSpy.mockResolvedValueOnce(Response.json({
        data: { issues: { nodes: [] } },
        errors: [{ message: "Too many requests", extensions: { code: "RATELIMITED" } }],
      }));
      expect(await searchLinearIssues({ query: "WEB-1 WEB-2" }, baseCtx)).toMatchObject({
        status: "unavailable", reason: expect.stringContaining("Too many requests"),
      });
    });

    it("bounds the batch without silently dropping keys or sending a fuzzy query", async () => {
      const query = Array.from({ length: 51 }, (_, i) => `T-${i + 1}`).join(" ");
      expect(await searchLinearIssues({ query }, baseCtx)).toMatchObject({
        status: "unavailable", reason: expect.stringContaining("50"),
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it.each(["WEB-1", "compare WEB-1 and WEB-2", "WEB-1 WEB-2 signup"])("preserves ordinary search for %s", async query => {
      fetchSpy.mockResolvedValueOnce(Response.json({ data: { searchIssues: { nodes: [] } } }));
      await searchLinearIssues({ query }, baseCtx);
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body).variables.term).toBe(query);
    });
  });

  it("returns unavailable when integration is not connected", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue(null);
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
  });

  it("returns unavailable when integration status is not active", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({ status: "error", credentials: "x", configuration: {} });
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
  });

  it("returns ok with mapped issues on happy path", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            searchIssues: {
              nodes: [{
                id: "i_1", identifier: "ENG-100", title: "Fix tests",
                state: { name: "In Progress" },
                assignee: { name: "Dana" },
                priority: 2,
                updatedAt: "2026-05-15T00:00:00Z",
                url: "https://linear.app/co/issue/ENG-100",
              }],
            },
          },
        }),
        { status: 200 },
      ),
    );
    const result = await searchLinearIssues({ query: "tests" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data[0]).toMatchObject({
      id: "i_1", identifier: "ENG-100", title: "Fix tests",
      state: "In Progress", assigneeName: "Dana", priority: 2,
    });
  });

  // Linear access tokens expire too. Reading the stored one as it is made the
  // search fail once it had, until the hourly sync happened to renew it.
  it("searches with the renewed token, not the stored one", async () => {
    const integration = { status: "active", credentials: "encrypted", configuration: {} };
    (storage.getIntegrationByType as any).mockResolvedValue(integration);
    fresh.getFreshCredentials.mockResolvedValueOnce({ access_token: "renewed" });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { issues: { nodes: [] } } }), { status: 200 }),
    );
    await searchLinearIssues({}, baseCtx as any);
    expect(fresh.getFreshCredentials).toHaveBeenCalledWith(integration);
    const headers = (fetchSpy.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer renewed");
  });

  it("asks for a reconnect, and calls nothing, when the token cannot be renewed", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fresh.getFreshCredentials.mockResolvedValueOnce(null);
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result).toEqual({ status: "unavailable", reason: expect.stringContaining("Reconnect Linear") });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("maps AUTHENTICATION_ERROR to unavailable with reconnect prompt", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          errors: [{ message: "Auth failed", extensions: { code: "AUTHENTICATION_ERROR" } }],
        }),
        { status: 200 },
      ),
    );
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result).toEqual({
      status: "unavailable",
      reason: expect.stringContaining("Reconnect"),
    });
  });

  it("maps RATELIMITED to unavailable with rate-limit message", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          errors: [{ message: "Too many requests", extensions: { code: "RATELIMITED" } }],
        }),
        { status: 200 },
      ),
    );
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toMatch(/rate.*limit|too many/);
  });

  it("maps generic GraphQL error to unavailable with the message", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          errors: [{ message: "weird issue", extensions: { code: "WEIRD" } }],
        }),
        { status: 200 },
      ),
    );
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("weird issue");
  });

  // Linear's `issues` field has no `query` argument: sending one is a 400 on
  // every call (found on the native Linear proof, 2026-11-28). Text search is
  // `searchIssues(term:)`.
  it("searches text through searchIssues with the term, never a query argument", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { searchIssues: { nodes: [] } } }), { status: 200 }),
    );
    await searchLinearIssues({
      query: "blocked",
      filter: { teamId: "t_1", state: "started", assigneeId: "u_2", updatedSince: "2026-05-01" },
      limit: 25,
    }, baseCtx as any);

    const fetchCall = fetchSpy.mock.calls[0];
    const body = JSON.parse((fetchCall[1] as RequestInit).body as string);
    expect(body.query).toContain("searchIssues(");
    expect(body.query).not.toMatch(/query:\s*\$query/);
    expect(body.variables.term).toBe("blocked");
    expect(body.variables).not.toHaveProperty("query");
    expect(body.variables.first).toBe(25);
    expect(body.variables.filter.team).toEqual({ id: { eq: "t_1" } });
    expect(body.variables.filter.state).toEqual({ type: { eq: "started" } });
    expect(body.variables.filter.assignee).toEqual({ id: { eq: "u_2" } });
    expect(body.variables.filter.updatedAt).toEqual({ gte: "2026-05-01" });
  });

  // Pace had no way to ask for one project's issues, and then told the user
  // Linear had no projects (2026-11-28 self-host proof).
  it("filters by project name, case ignored, and says each issue's project", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { issues: { nodes: [
        { id: "i_1", identifier: "ENG-1", title: "A", state: { name: "Todo" }, project: { name: "Mobile app" } },
        { id: "i_2", identifier: "ENG-2", title: "B", state: { name: "Todo" }, project: null },
      ] } } }), { status: 200 }),
    );
    const result = await searchLinearIssues({ filter: { projectName: " mobile " } }, baseCtx as any);

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body.variables.filter.project).toEqual({ name: { containsIgnoreCase: "mobile" } });
    expect(body.query).toMatch(/project\s*{\s*name\s*}/);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.map((r) => r.projectName)).toEqual(["Mobile app", null]);
  });

  // Linear answers a GraphQL validation error with HTTP 400 and the reason in
  // the body; dropping the body is what hid the `query` argument bug.
  it("surfaces Linear's error text on a non-200 answer", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'Unknown argument "x" on field "Query.issues".' }] }), { status: 400 }),
    );
    const result = await searchLinearIssues({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status === "unavailable") expect(result.reason).toContain('Unknown argument "x"');
  });

  it("lists through issues, with no query argument, when there is no text", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { issues: { nodes: [{ id: "i_2", identifier: "SOH-1", title: "T", state: { name: "Backlog" } }] } } }), { status: 200 }),
    );
    const result = await searchLinearIssues({ filter: { state: "backlog" } }, baseCtx as any);
    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body.query).toContain("issues(");
    // Most recently updated first: Linear's default is creation order, so with
    // 50+ old issues a fresh update fell past the cap (2026-11-28 live proof).
    expect(body.query).toContain("orderBy: updatedAt");
    expect(body.query).not.toContain("searchIssues");
    expect(body.query).not.toContain("$query");
    expect(body.variables).not.toHaveProperty("query");
    expect(body.variables).not.toHaveProperty("term");
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.data[0].identifier).toBe("SOH-1");
  });

  it("clamps limit to max 50", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { issues: { nodes: [] } } }), { status: 200 }),
    );
    await searchLinearIssues({ limit: 999 }, baseCtx as any);
    const fetchCall = fetchSpy.mock.calls[0];
    const body = JSON.parse((fetchCall[1] as RequestInit).body as string);
    expect(body.variables.first).toBe(50);
  });

  it("uses Bearer prefix in Authorization header (D5 codex finding #6)", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { issues: { nodes: [] } } }), { status: 200 }),
    );
    await searchLinearIssues({}, baseCtx as any);
    const fetchCall = fetchSpy.mock.calls[0];
    const headers = (fetchCall[1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok");
  });
});
