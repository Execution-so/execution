import { describe, it, expect, vi, afterEach } from "vitest";
import { probeLinear } from "./linear-probe";

describe("probeLinear", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns ok with teams + organization on success", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          teams: { nodes: [{ id: "t1", name: "Mobile", key: "MOB" }] },
          organization: { id: "o1", name: "Acme" },
        },
      }),
    }) as any;

    const result = await probeLinear({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.teams).toHaveLength(1);
      expect(result.data.organization?.name).toBe("Acme");
    }
  });

  it("returns ok:false authExpired=true on 401", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 }) as any;
    const result = await probeLinear({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });

  it("returns ok:false retryable=true on 5xx", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 }) as any;
    const result = await probeLinear({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.retryable).toBe(true);
  });

  it("returns authExpired=true on missing access_token", async () => {
    const result = await probeLinear({ workspaceId: "w", credentials: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });
});
