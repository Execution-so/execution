import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The private getLinearCredentials reads getIntegrationByType (storage) +
// decryptCredentials/tokenNeedsRefresh (oauth-helpers). Mock both so the cred
// path returns valid creds without a DB, then stub global.fetch for the one
// GraphQL count call. vi.hoisted so the mock fn exists before vi.mock hoists.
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

import { countLinearIssues } from "./linear-sync";

describe("countLinearIssues", () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    vi.clearAllMocks();
    getIntegrationByType.mockResolvedValue({ id: "int-1", status: "active", substrate: "native", credentials: "enc" });
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns issues + projects counts from a single GraphQL read", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          issues: { nodes: Array.from({ length: 42 }, (_, i) => ({ id: `i${i}` })) },
          projects: { nodes: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}` })) },
        },
      }),
    }) as any;

    const result = await countLinearIssues("ws-1");
    expect(result).toEqual({ issues: 42, projects: 5, issuesCapped: false });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("request body contains issues(first: 250) and projects selection (Fix 3 shape guard)", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          issues: { nodes: [] },
          projects: { nodes: [] },
        },
      }),
    }) as any;

    await countLinearIssues("ws-1");
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.query).toContain("issues(first: 250)");
    expect(body.query).toContain("projects");
  });

  it("flags issuesCapped when the issue page hits the 250 cap", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          issues: { nodes: Array.from({ length: 250 }, (_, i) => ({ id: `i${i}` })) },
          projects: { nodes: [{ id: "p1" }] },
        },
      }),
    }) as any;

    const result = await countLinearIssues("ws-1");
    expect(result.issues).toBe(250);
    expect(result.issuesCapped).toBe(true);
  });

  it("honest zero: a 200 with empty nodes returns 0s (genuine empty workspace)", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: { issues: { nodes: [] }, projects: { nodes: [] } } }),
    }) as any;

    const result = await countLinearIssues("ws-1");
    expect(result).toEqual({ issues: 0, projects: 0, issuesCapped: false });
  });

  it("non-2xx response (e.g. 429) REJECTS — sampler degrades to 'Connected', NOT dishonest '0'", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({ errors: [{ message: "rate limited" }] }),
    }) as any;

    await expect(countLinearIssues("ws-1")).rejects.toThrow("Linear count failed: 429");
  });

  it("returns zeros when no credentials are available", async () => {
    getIntegrationByType.mockResolvedValue(null);
    global.fetch = vi.fn() as any;
    const result = await countLinearIssues("ws-1");
    expect(result).toEqual({ issues: 0, projects: 0, issuesCapped: false });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

// F2 (2026-10-14, backlog tech debt): a Composio row shares integrationType
// "linear" with the native one; its credentials are not a native token.
describe("linear native credentials", () => {
  it("treats a substrate=composio row as not connected: no fetch, nothing counted", async () => {
    getIntegrationByType.mockResolvedValue({ id: "int-2", status: "active", substrate: "composio", credentials: "enc" });
    global.fetch = vi.fn() as any;
    await countLinearIssues("ws-1");
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
