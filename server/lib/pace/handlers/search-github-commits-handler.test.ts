import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  listActiveMappingsForWorkspace: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
}));

vi.mock("../../integrations/github-app/client", () => ({
  listCommits: vi.fn(),
  listInstallationRepos: vi.fn(),
}));

import { searchGithubCommits } from "./search-github-commits-handler";
import { searchGithubCommitsTool } from "../tools/search-github-commits";
import * as storage from "../../../storage";
import * as client from "../../integrations/github-app/client";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

function mapping(over: Partial<{
  initiativeId: string;
  installationId: string;
  repoFullName: string;
  branchPattern: string | null;
}> = {}) {
  return {
    initiativeId: over.initiativeId ?? "init_1",
    workspaceId: "ws_1",
    installationId: over.installationId ?? "inst_1",
    repoFullName: over.repoFullName ?? "acme/api",
    branchPattern: over.branchPattern !== undefined ? over.branchPattern : null,
    status: "active",
  };
}

function commit(over: Partial<client.GithubCommitResult> = {}): client.GithubCommitResult {
  return {
    sha: over.sha ?? "abc123",
    repo: over.repo ?? "acme/api",
    message: over.message ?? "fix: resolve auth issue",
    authorLogin: over.authorLogin ?? "dana",
    authorName: over.authorName ?? "Dana",
    committedAt: over.committedAt ?? "2026-05-10T12:00:00Z",
    url: over.url ?? "https://github.com/acme/api/commit/abc123",
  };
}

/** Octokit-shaped thrown error (mapOctokitError duck-types `.status`). */
function octokitError(status: number, headers?: Record<string, unknown>): Error {
  const err = new Error(`HTTP ${status}`) as Error & {
    status: number;
    response?: { headers?: Record<string, unknown> };
  };
  err.status = status;
  if (headers) err.response = { headers };
  return err;
}

const installed = { id: "gh_1", workspaceId: "ws_1", installationId: "inst_1" };

describe("searchGithubCommits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(installed);
  });

  it("happy path: repo in active mappings + installation list → ok, commits returned, linkedInitiativeIds from active mappings", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/api" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
    ]);
    (client.listCommits as any).mockResolvedValue([commit({ sha: "sha1" })]);

    const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0].sha).toBe("sha1");
    expect(result.data[0].linkedInitiativeIds).toEqual(["init_a"]);

    // §17.12: installation resolved via the mapping's installationId.
    expect(client.listCommits).toHaveBeenCalledWith(
      "inst_1",
      expect.objectContaining({ repoFullName: "acme/api" }),
    );
  });

  it("§17.1 auth boundary: active mapping for repo NOT in installation list → not_found; listCommits never called", async () => {
    // The mapping claims acme/secret, but the installation only really lists acme/api.
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/secret" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
    ]);

    const result = await searchGithubCommits({ repo: "acme/secret" }, baseCtx as any);

    expect(result.status).toBe("not_found");
    // listCommits must NEVER be called for a repo that fails the boundary.
    expect(client.listCommits).not.toHaveBeenCalled();
  });

  it("repo not in active mappings → not_found, listCommits never called", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/api" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
    ]);

    const result = await searchGithubCommits({ repo: "acme/other" }, baseCtx as any);

    expect(result.status).toBe("not_found");
    expect(client.listCommits).not.toHaveBeenCalled();
  });

  it("no installation (getGithubInstallationByWorkspace null) → unavailable", async () => {
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(null);
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([]);

    const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("not connected");
  });

  describe("§17.9 branch pattern matching", () => {
    it("branchPattern 'release/*': initiativeId ABSENT from linkedInitiativeIds when querying default branch 'main'", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
        mapping({ initiativeId: "init_release", branchPattern: "release/*" }),
        mapping({ initiativeId: "init_any", branchPattern: null }),
      ]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockResolvedValue([commit()]);

      // No explicit branch → defaults to repo's default_branch "main"
      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      // init_release (release/*) must NOT match "main"
      expect(result.data[0].linkedInitiativeIds).not.toContain("init_release");
      // init_any (null pattern) must ALWAYS match
      expect(result.data[0].linkedInitiativeIds).toContain("init_any");
    });

    it("branchPattern 'release/*': initiativeId PRESENT in linkedInitiativeIds when branch is 'release/v2'", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
        mapping({ initiativeId: "init_release", branchPattern: "release/*" }),
        mapping({ initiativeId: "init_any", branchPattern: null }),
      ]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockResolvedValue([commit()]);

      const result = await searchGithubCommits(
        { repo: "acme/api", branch: "release/v2" },
        baseCtx as any,
      );

      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      // init_release (release/*) must match "release/v2"
      expect(result.data[0].linkedInitiativeIds).toContain("init_release");
      // init_any (null pattern) must ALWAYS match
      expect(result.data[0].linkedInitiativeIds).toContain("init_any");
    });

    it("branchPattern null mapping is always present regardless of queried branch", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
        mapping({ initiativeId: "init_always", branchPattern: null }),
      ]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockResolvedValue([commit()]);

      const result = await searchGithubCommits(
        { repo: "acme/api", branch: "some-feature" },
        baseCtx as any,
      );

      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data[0].linkedInitiativeIds).toContain("init_always");
    });
  });

  describe("since default", () => {
    it("omitted `since` → listCommits called with a since ≈ 30 days ago", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockResolvedValue([]);

      const before = Date.now();
      await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);
      const after = Date.now();

      expect(client.listCommits).toHaveBeenCalledOnce();
      const callArgs = (client.listCommits as any).mock.calls[0][1];

      // `since` must be defined and parse to a date approx 30 days before now.
      expect(callArgs.since).toBeDefined();
      const sinceMs = new Date(callArgs.since).getTime();
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      // Allow ±5s tolerance for test execution time.
      expect(sinceMs).toBeGreaterThanOrEqual(before - thirtyDaysMs - 5000);
      expect(sinceMs).toBeLessThanOrEqual(after - thirtyDaysMs + 5000);
    });

    it("explicit `since` is passed through unchanged", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockResolvedValue([]);

      await searchGithubCommits(
        { repo: "acme/api", since: "2026-01-01T00:00:00Z" },
        baseCtx as any,
      );

      const callArgs = (client.listCommits as any).mock.calls[0][1];
      expect(callArgs.since).toBe("2026-01-01T00:00:00Z");
    });
  });

  describe("error mapping", () => {
    it("Octokit 401 → unavailable with reconnect hint", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockRejectedValue(octokitError(401));

      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("unavailable");
      if (result.status !== "unavailable") return;
      expect(result.reason.toLowerCase()).toContain("reconnect");
    });

    it("plain 403 (missing_scope) → not_found, byte-identical to unmapped reason (zero-leakage)", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      // 403 with NO rate-limit header → mapOctokitError → missing_scope
      (client.listCommits as any).mockRejectedValue(octokitError(403));

      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("not_found");
      if (result.status !== "not_found") return;
      // Same reason an UNMAPPED repo returns — the two "can't access" cases must
      // be indistinguishable (§17.1 zero-leakage).
      expect(result.reason).toContain("not linked to any initiative");
    });

    it("404 → not_found (zero-leakage, same reason)", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockRejectedValue(octokitError(404));

      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("not_found");
      if (result.status !== "not_found") return;
      expect(result.reason).toContain("not linked to any initiative");
    });

    it("rate-limit 403 + x-ratelimit-remaining 0 → unavailable", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockResolvedValue([
        { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
      ]);
      (client.listCommits as any).mockRejectedValue(
        octokitError(403, { "x-ratelimit-remaining": "0" }),
      );

      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("unavailable");
      if (result.status !== "unavailable") return;
      expect(result.reason.toLowerCase()).toContain("rate limit");
    });

    it("rate-limit during listInstallationRepos → unavailable, listCommits never called", async () => {
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockRejectedValue(
        octokitError(403, { "x-ratelimit-remaining": "0" }),
      );

      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("unavailable");
      if (result.status !== "unavailable") return;
      expect(result.reason.toLowerCase()).toContain("rate limit");
      expect(client.listCommits).not.toHaveBeenCalled();
    });

    it("non-rate-limit error from listInstallationRepos → not_found (fail-closed); listCommits never called", async () => {
      // A 500 listing repos must NOT fall open — the repo simply doesn't pass
      // the boundary, so we return not_found and never reach listCommits.
      (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
      (client.listInstallationRepos as any).mockRejectedValue(octokitError(500));

      const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

      expect(result.status).toBe("not_found");
      expect(client.listCommits).not.toHaveBeenCalled();
    });
  });

  it("truncation hint when results hit limit", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
    ]);
    const commits = Array.from({ length: 5 }, (_, i) =>
      commit({ sha: `sha${i}`, committedAt: `2026-05-${10 + i}T00:00:00Z` }),
    );
    (client.listCommits as any).mockResolvedValue(commits);

    const result = await searchGithubCommits({ repo: "acme/api", limit: 5 }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(5);
    expect(result.truncation).toBeDefined();
    expect(result.truncation!.returned).toBe(5);
    expect(result.truncation!.hint).toContain("5 commits");
  });

  it("§17.8 guard: tool def inputSchema has no `query` property", () => {
    const schema = searchGithubCommitsTool.inputSchema as { properties?: Record<string, unknown> };
    expect(schema.properties).not.toHaveProperty("query");
  });

  it("empty result: listCommits returns [] → ok with []", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
    ]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

    expect(result).toEqual({ status: "ok", data: [] });
  });

  it("§17.2: two active mappings on the same repo both appear in linkedInitiativeIds", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/api" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/api" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/api", private: true, default_branch: "main" },
    ]);
    (client.listCommits as any).mockResolvedValue([commit()]);

    const result = await searchGithubCommits({ repo: "acme/api" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data[0].linkedInitiativeIds.sort()).toEqual(["init_a", "init_b"]);
  });
});
