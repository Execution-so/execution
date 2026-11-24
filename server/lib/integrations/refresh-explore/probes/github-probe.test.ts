import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../../github-app/client", () => ({
  listInstallationRepos: vi.fn(),
}));

import { probeGitHub } from "./github-probe";
import { listInstallationRepos } from "../../github-app/client";

describe("probeGitHub", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns ok with repos on success", async () => {
    (listInstallationRepos as any).mockResolvedValueOnce([
      { id: 1, full_name: "acme/web", default_branch: "main" },
      { id: 2, full_name: "acme/api", default_branch: "main" },
    ]);

    const result = await probeGitHub({
      workspaceId: "w",
      installationId: "12345",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.repos).toHaveLength(2);
      expect(result.data.repos[0].fullName).toBe("acme/web");
      expect(result.data.repos[0].defaultBranch).toBe("main");
    }
  });

  it("returns authExpired=true on missing installationId", async () => {
    const result = await probeGitHub({ workspaceId: "w" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });

  it("returns authExpired=true on 401", async () => {
    (listInstallationRepos as any).mockRejectedValueOnce(
      Object.assign(new Error("Bad credentials"), { status: 401 }),
    );
    const result = await probeGitHub({
      workspaceId: "w",
      installationId: "12345",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.authExpired).toBe(true);
  });

  it("returns retryable=true on 5xx", async () => {
    (listInstallationRepos as any).mockRejectedValueOnce(
      Object.assign(new Error("server down"), { status: 503 }),
    );
    const result = await probeGitHub({
      workspaceId: "w",
      installationId: "12345",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.retryable).toBe(true);
  });
});
