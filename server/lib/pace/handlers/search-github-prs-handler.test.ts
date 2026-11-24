import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  listActiveMappingsForWorkspace: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
  getGithubInstallationByInstallationId: vi.fn(),
}));

vi.mock("../../integrations/github-app/client", () => ({
  searchPrs: vi.fn(),
  listInstallationRepos: vi.fn(),
}));

import { searchGithubPrs } from "./search-github-prs-handler";
import * as storage from "../../../storage";
import * as client from "../../integrations/github-app/client";
import { _resetGithubSearchSlotsForTests } from "../../integrations/github-app/github-concurrency";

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
}> = {}) {
  return {
    initiativeId: over.initiativeId ?? "init_1",
    workspaceId: "ws_1",
    installationId: over.installationId ?? "inst_1",
    repoFullName: over.repoFullName ?? "acme/payments",
    branchPattern: null,
    status: "active",
  };
}

function pr(over: Partial<client.GithubPrResult> = {}): client.GithubPrResult {
  return {
    number: over.number ?? 1,
    repo: over.repo ?? "acme/payments",
    title: over.title ?? "Fix auth bug",
    state: over.state ?? "open",
    authorLogin: over.authorLogin ?? "dana",
    authorName: over.authorName ?? "Dana",
    draft: over.draft ?? false,
    reviewDecision: over.reviewDecision ?? null,
    createdAt: over.createdAt ?? "2026-05-10T00:00:00Z",
    updatedAt: over.updatedAt ?? "2026-05-15T00:00:00Z",
    mergedAt: over.mergedAt ?? null,
    url: over.url ?? "https://github.com/acme/payments/pull/1",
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

describe("searchGithubPrs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetGithubSearchSlotsForTests();
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(installed);
  });

  it("happy path: returns ok with linkedInitiativeIds from active mappings", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockResolvedValue([pr({ number: 7, repo: "acme/payments" })]);

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0].number).toBe(7);
    expect(result.data[0].linkedInitiativeIds).toEqual(["init_a"]);

    // §17.12: installation resolved via the mapping's installationId.
    expect(client.searchPrs).toHaveBeenCalledWith(
      "inst_1",
      expect.objectContaining({ repo: "acme/payments", state: "open" }),
    );
  });

  it("empty result: searchPrs returns [] → ok with []", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockResolvedValue([]);

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);
    expect(result).toEqual({ status: "ok", data: [] });
  });

  it("§17.1 auth boundary: active mapping but NOT in installation repo list → not_found (poison-resistance)", async () => {
    // The mapping claims acme/secret, but the installation only really lists acme/payments.
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/secret" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);

    const result = await searchGithubPrs({ repo: "acme/secret" }, baseCtx as any);

    expect(result.status).toBe("not_found");
    // searchPrs must NEVER be called for a repo that fails the boundary.
    expect(client.searchPrs).not.toHaveBeenCalled();
  });

  it("§17.1 auth boundary (cross-repo): poisoned repo is excluded, accessible repo still searched", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/secret" }), // poisoned
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockResolvedValue([pr({ repo: "acme/payments" })]);

    const result = await searchGithubPrs({}, baseCtx as any);

    expect(result.status).toBe("ok");
    // Only the accessible repo was scanned.
    expect(client.searchPrs).toHaveBeenCalledTimes(1);
    expect(client.searchPrs).toHaveBeenCalledWith(
      "inst_1",
      expect.objectContaining({ repo: "acme/payments" }),
    );
  });

  it("input.repo not in active mappings at all → not_found", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);

    const result = await searchGithubPrs({ repo: "acme/other" }, baseCtx as any);
    expect(result.status).toBe("not_found");
    expect(client.searchPrs).not.toHaveBeenCalled();
  });

  it("no installation (getGithubInstallationByWorkspace null) → unavailable", async () => {
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(null);
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([]);

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("not connected");
  });

  it("Octokit 401 (searchPrs throws) → unavailable with reconnect", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockRejectedValue(octokitError(401));

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("reconnect");
  });

  it("Octokit 403 + x-ratelimit-remaining 0 → unavailable (rate_limited) and short-circuits", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/billing" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
      { id: 2, full_name: "acme/billing", private: true, default_branch: "main" },
    ]);
    // First repo throws rate-limited; second would succeed if not short-circuited.
    (client.searchPrs as any)
      .mockRejectedValueOnce(octokitError(403, { "x-ratelimit-remaining": "0" }))
      .mockResolvedValueOnce([pr({ repo: "acme/billing" })]);

    const result = await searchGithubPrs({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
  });

  it("truncation hint when results hit limit", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    const prs = Array.from({ length: 5 }, (_, i) =>
      pr({ number: i + 1, updatedAt: `2026-05-${10 + i}T00:00:00Z` }),
    );
    (client.searchPrs as any).mockResolvedValue(prs);

    const result = await searchGithubPrs({ repo: "acme/payments", limit: 5 }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(5);
    expect(result.truncation).toBeDefined();
    expect(result.truncation!.returned).toBe(5);
    // Sorted by updatedAt desc.
    expect(result.data[0].number).toBe(5);
  });

  it("cross-repo: >15 searchable repos → only 15 scanned + truncation hint", async () => {
    const repos = Array.from({ length: 20 }, (_, i) => `acme/repo${i}`);
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue(
      repos.map((r, i) => mapping({ initiativeId: `init_${i}`, repoFullName: r })),
    );
    (client.listInstallationRepos as any).mockResolvedValue(
      repos.map((r, i) => ({ id: i, full_name: r, private: true, default_branch: "main" })),
    );
    (client.searchPrs as any).mockResolvedValue([]);

    const result = await searchGithubPrs({}, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(client.searchPrs).toHaveBeenCalledTimes(15);
    expect(result.truncation).toBeDefined();
    expect(result.truncation!.hint).toContain("15");
  });

  it("§17.2: linkedInitiativeIds reflects ONLY active mappings on the matching repo", async () => {
    // Two active mappings on the SAME repo (two initiatives) + one on another repo.
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_c", repoFullName: "acme/billing" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
      { id: 2, full_name: "acme/billing", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockResolvedValue([pr({ repo: "acme/payments" })]);

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data[0].linkedInitiativeIds.sort()).toEqual(["init_a", "init_b"]);
    // init_c (acme/billing) must NOT leak onto a acme/payments PR.
    expect(result.data[0].linkedInitiativeIds).not.toContain("init_c");
  });

  it("cross-repo best-effort: one repo fails (404), other succeeds → ok with the survivor", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/billing" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
      { id: 2, full_name: "acme/billing", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockImplementation((_inst: string, opts: { repo: string }) => {
      if (opts.repo === "acme/payments") return Promise.reject(octokitError(404));
      return Promise.resolve([pr({ repo: "acme/billing", number: 99 })]);
    });

    const result = await searchGithubPrs({}, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0].number).toBe(99);
  });

  it("cross-repo: every repo fails → unavailable", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/billing" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
      { id: 2, full_name: "acme/billing", private: true, default_branch: "main" },
    ]);
    (client.searchPrs as any).mockRejectedValue(octokitError(500));

    const result = await searchGithubPrs({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
  });

  it("plain 403 (missing_scope) single-repo → not_found, byte-identical to the unmapped reason (zero-leakage)", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    // 403 with NO rate-limit header → mapOctokitError → missing_scope.
    (client.searchPrs as any).mockRejectedValue(octokitError(403));

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);
    expect(result.status).toBe("not_found");
    if (result.status !== "not_found") return;
    // Same reason an UNMAPPED repo returns — the two "can't access" cases must
    // be indistinguishable (§17.1 zero-leakage).
    expect(result.reason).toContain("not linked to any initiative");
  });

  it("rate-limit during listInstallationRepos → unavailable, searchPrs never called", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([mapping()]);
    (client.listInstallationRepos as any).mockRejectedValue(
      octokitError(403, { "x-ratelimit-remaining": "0" }),
    );

    const result = await searchGithubPrs({ repo: "acme/payments" }, baseCtx as any);
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
    expect(client.searchPrs).not.toHaveBeenCalled();
  });

  it("rate-limit short-circuit: 12 repos all rate-limited → searchPrs fires at most the concurrency cap, not all 12", async () => {
    const repos = Array.from({ length: 12 }, (_, i) => `acme/repo${i}`);
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue(
      repos.map((r, i) => mapping({ initiativeId: `init_${i}`, repoFullName: r })),
    );
    (client.listInstallationRepos as any).mockResolvedValue(
      repos.map((r, i) => ({ id: i, full_name: r, private: true, default_branch: "main" })),
    );
    (client.searchPrs as any).mockRejectedValue(octokitError(403, { "x-ratelimit-remaining": "0" }));

    const result = await searchGithubPrs({}, baseCtx as any);
    expect(result.status).toBe("unavailable");
    // Once the limit is hit, repos still queued behind the concurrency semaphore
    // bail without calling searchPrs — so far fewer than 12 calls fire.
    expect((client.searchPrs as any).mock.calls.length).toBeLessThanOrEqual(5);
  });
});
