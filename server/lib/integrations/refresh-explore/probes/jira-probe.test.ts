import { describe, it, expect, vi, afterEach } from "vitest";
import { probeJira } from "./jira-probe";

describe("probeJira", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns ok with cloudId + projects on success (two-call flow)", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: "cloud-1", name: "Acme Cloud" }],
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          values: [
            { id: "10000", key: "PROJ", name: "Project Alpha" },
            { id: "10001", key: "BETA", name: "Beta" },
          ],
        }),
      }) as any;

    const result = await probeJira({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.cloudId).toBe("cloud-1");
      expect(result.data.cloudName).toBe("Acme Cloud");
      expect(result.data.projects).toHaveLength(2);
      expect(result.data.projects[0].key).toBe("PROJ");
    }
  });

  it("returns authExpired=true when the cloud call returns 401", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 }) as any;
    const result = await probeJira({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.authExpired).toBe(true);
      expect(result.reason).toContain("accessible-resources");
    }
  });

  it("returns retryable=true when the projects call returns 5xx (cloud succeeded)", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: "cloud-1", name: "Acme Cloud" }],
      })
      .mockResolvedValueOnce({ ok: false, status: 503 }) as any;
    const result = await probeJira({
      workspaceId: "w",
      credentials: { access_token: "tok" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(true);
      expect(result.reason).toContain("project/search");
    }
  });

  it("returns authExpired=true on missing access_token", async () => {
    const result = await probeJira({ workspaceId: "w", credentials: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });
});
