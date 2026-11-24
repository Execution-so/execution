import { describe, it, expect, vi, afterEach } from "vitest";
import { probeClickUp } from "./clickup-probe";

describe("probeClickUp", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns ok with teams + spaces on success", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        teams: [
          {
            id: "team-1",
            name: "Acme",
            spaces: [
              { id: "sp-1", name: "Product" },
              { id: "sp-2", name: "Eng" },
            ],
          },
        ],
      }),
    }) as any;

    const result = await probeClickUp({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.teams).toHaveLength(1);
      expect(result.data.teams[0].spaces).toHaveLength(2);
      expect(result.data.teams[0].spaces[0].name).toBe("Product");
    }
  });

  it("returns ok:false authExpired=true on 401", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 }) as any;
    const result = await probeClickUp({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });

  it("returns ok:false retryable=true on 5xx", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 }) as any;
    const result = await probeClickUp({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.retryable).toBe(true);
  });

  it("returns authExpired=true on missing access_token", async () => {
    const result = await probeClickUp({ workspaceId: "w", credentials: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });
});
