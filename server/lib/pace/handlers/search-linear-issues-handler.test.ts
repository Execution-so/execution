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
            issues: {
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

  it("forwards filter + query parameters to GraphQL variables", async () => {
    (storage.getIntegrationByType as any).mockResolvedValue({
      status: "active", credentials: "encrypted", configuration: {},
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { issues: { nodes: [] } } }), { status: 200 }),
    );
    await searchLinearIssues({
      query: "blocked",
      filter: { teamId: "t_1", state: "started", assigneeId: "u_2", updatedSince: "2026-05-01" },
      limit: 25,
    }, baseCtx as any);

    const fetchCall = fetchSpy.mock.calls[0];
    const body = JSON.parse((fetchCall[1] as RequestInit).body as string);
    expect(body.variables.query).toBe("blocked");
    expect(body.variables.first).toBe(25);
    expect(body.variables.filter.team).toEqual({ id: { eq: "t_1" } });
    expect(body.variables.filter.state).toEqual({ type: { eq: "started" } });
    expect(body.variables.filter.assignee).toEqual({ id: { eq: "u_2" } });
    expect(body.variables.filter.updatedAt).toEqual({ gte: "2026-05-01" });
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
