import { describe, it, expect, vi, afterEach } from "vitest";
import { probeSlack } from "./slack-probe";

describe("probeSlack", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns ok with channels on success (HTTP 200 + body ok=true)", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        channels: [
          { id: "C1", name: "general" },
          { id: "C2", name: "random" },
        ],
      }),
    }) as any;

    const result = await probeSlack({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.channels).toHaveLength(2);
      expect(result.data.channels[0].name).toBe("general");
    }
  });

  it("returns authExpired=true on HTTP 200 with body ok=false (Slack two-tier error)", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: false, error: "invalid_auth" }),
    }) as any;
    const result = await probeSlack({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.authExpired).toBe(true);
      expect(result.retryable).toBe(false);
      expect(result.reason).toBe("invalid_auth");
    }
  });

  it("returns ok:false retryable=true on 5xx", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 }) as any;
    const result = await probeSlack({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.retryable).toBe(true);
  });

  it("returns authExpired=true on missing access_token", async () => {
    const result = await probeSlack({ workspaceId: "w", credentials: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });
});
