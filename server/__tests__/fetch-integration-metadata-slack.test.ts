import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// fetchIntegrationMetadata imports storage transitively via the route module.
// Stub storage so the import doesn't reach into a real DB.
vi.mock("../storage", () => ({
  createIntegration: vi.fn(),
  getWorkspaceIntegrations: vi.fn(),
  getIntegrationByType: vi.fn(),
  createAuditLog: vi.fn(),
}));

vi.mock("../storage-scoped", () => ({
  updateIntegrationInWorkspace: vi.fn(),
  deleteIntegrationInWorkspace: vi.fn(),
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../lib/billing/tier-guard", () => ({
  requireConnector: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../lib/oauth-state", () => ({
  createSignedState: vi.fn(),
  verifySignedState: vi.fn(),
}));

// Don't mock oauth-helpers: the scope-regression test below reaches into the real
// module via getOAuthUrl, and fetchIntegrationMetadata doesn't call any oauth-helpers
// functions itself (it operates on already-exchanged tokens).

import { fetchIntegrationMetadata } from "../routes/integrations";
import { getOAuthUrl } from "../lib/integrations/oauth-helpers";

describe("fetchIntegrationMetadata — Slack body-level error guard", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("returns {} (not {channels:[]}) when Slack responds 200 with ok:false", async () => {
    // Slack's contract: HTTP 200 + {ok:false, error:"missing_scope"} for scope/auth/rate-limit errors.
    // Without the data.ok guard we'd silently persist channels:[] and Pace would lose every Slack
    // channel from its context — the exact failure mode that masked the missing channels:read scope.
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: false, error: "missing_scope" }), { status: 200 })
    );

    const result = await fetchIntegrationMetadata("slack", { access_token: "tok" });

    expect(result).toEqual({});
    expect(result).not.toHaveProperty("channels");
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("Slack conversations.list returned ok=false")
    );
  });

  it("returns {channels:[...]} when Slack responds 200 with ok:true", async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          channels: [
            { id: "C123", name: "alerts" },
            { id: "C456", name: "general" },
          ],
        }),
        { status: 200 }
      )
    );

    const result = await fetchIntegrationMetadata("slack", { access_token: "tok" });

    expect(result).toEqual({
      channels: [
        { id: "C123", name: "alerts" },
        { id: "C456", name: "general" },
      ],
    });
  });

  it("returns {} on HTTP failure (preserves existing res.ok guard)", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));

    const result = await fetchIntegrationMetadata("slack", { access_token: "tok" });

    expect(result).toEqual({});
  });
});

describe("Slack OAuth scopes", () => {
  it("includes channels:read so conversations.list can return public channels", () => {
    process.env.SLACK_CLIENT_ID = "test-client-id";
    process.env.SLACK_CLIENT_SECRET = "test-client-secret";

    const url = getOAuthUrl("slack", "state-x", "https://example.com/cb");
    expect(url).not.toBeNull();

    const params = new URL(url!).searchParams;
    const scope = params.get("scope") || "";
    expect(scope.split(" ")).toContain("channels:read");
  });
});
