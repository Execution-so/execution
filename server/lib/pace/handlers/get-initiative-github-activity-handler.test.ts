import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Velocity counts are windowed against the SUT's internal `new Date()` (handler
// computes windowStart = now - windowDays). The fixtures below use absolute
// dates, so we FREEZE the clock to a fixed reference inside that window — making
// the suite deterministic regardless of the real date. Without this, the
// happy-path fixtures age out of the rolling window and prsMergedInWindow /
// commitsInWindow silently drop to 0 (a time-bomb that turned red ~2 weeks after
// authoring). Only `Date` is faked — github-concurrency uses no timers.
const FROZEN_NOW = new Date("2026-05-29T00:00:00Z");

vi.mock("../../../storage", () => ({
  getInitiative: vi.fn(),
  getMappingsForInitiative: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
}));

vi.mock("../../integrations/github-app/client", () => ({
  listInstallationRepos: vi.fn(),
  listOpenPrs: vi.fn(),
  searchPrs: vi.fn(),
  listCommits: vi.fn(),
}));

import { getInitiativeGithubActivity } from "./get-initiative-github-activity-handler";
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

function initiative(over: Partial<{ id: string; workspaceId: string; title: string }> = {}) {
  return {
    id: over.id ?? "init_1",
    workspaceId: over.workspaceId ?? "ws_1",
    title: over.title ?? "Auth refactor",
  };
}

function mapping(over: Partial<{
  initiativeId: string;
  installationId: string;
  repoFullName: string;
  branchPattern: string | null;
  mappingSource: "manual" | "ai_inferred";
  status: "proposed" | "active" | "rejected";
  confidence: string | null;
}> = {}) {
  return {
    initiativeId: over.initiativeId ?? "init_1",
    workspaceId: "ws_1",
    installationId: over.installationId ?? "inst_1",
    repoFullName: over.repoFullName ?? "acme/payments",
    branchPattern: over.branchPattern ?? null,
    mappingSource: over.mappingSource ?? "manual",
    status: over.status ?? "active",
    confidence: over.confidence ?? null,
  };
}

function pr(over: Partial<client.GithubPrResult> = {}): client.GithubPrResult {
  return {
    number: over.number ?? 1,
    repo: over.repo ?? "acme/payments",
    title: over.title ?? "Fix auth bug",
    state: over.state ?? "merged",
    authorLogin: over.authorLogin ?? "dana",
    authorName: over.authorName ?? "Dana",
    draft: over.draft ?? false,
    reviewDecision: over.reviewDecision ?? null,
    createdAt: over.createdAt ?? "2026-05-10T00:00:00Z",
    updatedAt: over.updatedAt ?? "2026-05-15T00:00:00Z",
    mergedAt: over.mergedAt ?? "2026-05-16T00:00:00Z",
    url: over.url ?? "https://github.com/acme/payments/pull/1",
  };
}

function openPr(over: Partial<client.GithubOpenPr> = {}): client.GithubOpenPr {
  return {
    number: over.number ?? 100,
    createdAt: over.createdAt ?? "2026-05-12T00:00:00Z",
    updatedAt: over.updatedAt ?? "2026-05-20T00:00:00Z",
    mergedAt: null,
    state: "open",
  };
}

function commit(over: Partial<client.GithubCommitResult> = {}): client.GithubCommitResult {
  return {
    sha: over.sha ?? "abc123",
    repo: over.repo ?? "acme/payments",
    message: over.message ?? "Fix the thing",
    authorLogin: over.authorLogin ?? "dana",
    authorName: over.authorName ?? "Dana",
    committedAt: over.committedAt ?? "2026-05-18T00:00:00Z",
    url: over.url ?? "https://github.com/acme/payments/commit/abc123",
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

describe("getInitiativeGithubActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FROZEN_NOW);
    _resetGithubSearchSlotsForTests();
    // Default: GitHub connected. The connected-check runs after the ownership
    // guard; tests that need the disconnected case override this.
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue({
      id: "gh_1",
      workspaceId: "ws_1",
      installationId: "inst_1",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("GitHub not connected (no installation) → unavailable (consistent with the other 3 tools)", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(null);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("not connected");
    // No mapping lookup or GitHub fetch once we know the app isn't connected.
    expect(storage.getMappingsForInitiative).not.toHaveBeenCalled();
    expect(client.listInstallationRepos).not.toHaveBeenCalled();
  });

  it("cross-workspace initiative → not_found (zero-leakage)", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative({ workspaceId: "ws_other" }));

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("not_found");
    expect(storage.getMappingsForInitiative).not.toHaveBeenCalled();
    expect(client.listInstallationRepos).not.toHaveBeenCalled();
  });

  it("missing initiative → not_found (zero-leakage)", async () => {
    (storage.getInitiative as any).mockResolvedValue(undefined);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_x" }, baseCtx as any);

    expect(result.status).toBe("not_found");
    expect(storage.getMappingsForInitiative).not.toHaveBeenCalled();
  });

  it("initiative exists, ZERO mappings → ok with empty arrays + zeroed velocity (NOT not_found)", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.linkedRepos).toEqual([]);
    expect(result.data.recentPrs).toEqual([]);
    expect(result.data.recentCommits).toEqual([]);
    expect(result.data.velocity).toEqual({
      commitsInWindow: 0,
      prsOpenedInWindow: 0,
      prsMergedInWindow: 0,
      avgPrMergeHours: null,
      openPrCount: 0,
      stalePrCount: 0,
    });
    // No activity fetches at all.
    expect(client.listInstallationRepos).not.toHaveBeenCalled();
    expect(client.listOpenPrs).not.toHaveBeenCalled();
    expect(client.searchPrs).not.toHaveBeenCalled();
    expect(client.listCommits).not.toHaveBeenCalled();
  });

  it("§15 Q2: rejected excluded; proposed listed but NOT fetched; active listed AND fetched", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active", mappingSource: "manual" }),
      mapping({ repoFullName: "acme/candidate", status: "proposed", mappingSource: "ai_inferred", confidence: "0.80" }),
      mapping({ repoFullName: "acme/rejected", status: "rejected" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
      { id: 2, full_name: "acme/candidate", private: true, default_branch: "main" },
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const repoNames = result.data.linkedRepos.map((r) => r.repoFullName).sort();
    // rejected is absent; active + proposed are present.
    expect(repoNames).toEqual(["acme/candidate", "acme/payments"]);
    expect(result.data.linkedRepos.find((r) => r.repoFullName === "acme/rejected")).toBeUndefined();

    const proposed = result.data.linkedRepos.find((r) => r.repoFullName === "acme/candidate");
    expect(proposed?.status).toBe("proposed");
    expect(proposed?.mappingSource).toBe("ai_inferred");
    expect(proposed?.confidence).toBe(0.8);

    const active = result.data.linkedRepos.find((r) => r.repoFullName === "acme/payments");
    expect(active?.status).toBe("active");

    // Activity fetched ONLY for the active repo, never the proposed one.
    // Exactly ONE call to each fetcher (the single active repo) — a count of >1
    // would mean the proposed repo was also fetched, violating §15 Q2.
    expect(client.listOpenPrs).toHaveBeenCalledTimes(1);
    expect(client.listOpenPrs).toHaveBeenCalledWith("inst_1", "acme/payments");
    expect(client.searchPrs).toHaveBeenCalledTimes(1);
    expect(client.listCommits).toHaveBeenCalledTimes(1);
    for (const call of (client.searchPrs as any).mock.calls) {
      expect(call[1].repo).toBe("acme/payments");
    }
    for (const call of (client.listCommits as any).mock.calls) {
      expect(call[1].repoFullName).toBe("acme/payments");
    }
    // The proposed repo is never fetched by any path.
    expect(client.searchPrs).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ repo: "acme/candidate" }),
    );
    expect((client.listOpenPrs as any).mock.calls.find((c: any[]) => c[1] === "acme/candidate")).toBeUndefined();
  });

  it("§17.1 auth boundary: active mapping NOT in installation repos → listed but NOT fetched", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/secret", status: "active" }), // poisoned: not in real list
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Still appears in linkedRepos (it's the user's own mapping) with status active.
    expect(result.data.linkedRepos).toHaveLength(1);
    expect(result.data.linkedRepos[0].repoFullName).toBe("acme/secret");
    expect(result.data.linkedRepos[0].status).toBe("active");
    // But NO activity fetched for it.
    expect(client.listOpenPrs).not.toHaveBeenCalled();
    expect(client.searchPrs).not.toHaveBeenCalled();
    expect(client.listCommits).not.toHaveBeenCalled();
    // Velocity zeroed because nothing was fetched.
    expect(result.data.velocity.openPrCount).toBe(0);
  });

  it("happy path: active+accessible repo → velocity computed, recentPrs/recentCommits populated + linkedInitiativeIds", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative({ id: "init_a" }));
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.listOpenPrs as any).mockResolvedValue([
      openPr({ number: 200 }),
      openPr({ number: 201 }),
    ]);
    (client.searchPrs as any).mockResolvedValue([
      pr({ number: 50, repo: "acme/payments", updatedAt: "2026-05-21T00:00:00Z" }),
      pr({ number: 51, repo: "acme/payments", updatedAt: "2026-05-22T00:00:00Z" }),
    ]);
    (client.listCommits as any).mockResolvedValue([
      commit({ sha: "c1", committedAt: "2026-05-18T00:00:00Z" }),
      commit({ sha: "c2", committedAt: "2026-05-19T00:00:00Z" }),
    ]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_a" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.initiativeId).toBe("init_a");
    expect(result.data.initiativeTitle).toBe("Auth refactor");

    // Velocity: open count from listOpenPrs (2), merged from searchPrs (2).
    expect(result.data.velocity.openPrCount).toBe(2);
    expect(result.data.velocity.prsMergedInWindow).toBe(2);
    expect(result.data.velocity.commitsInWindow).toBe(2);

    // recentPrs from merged PRs, sorted updatedAt desc.
    expect(result.data.recentPrs).toHaveLength(2);
    expect(result.data.recentPrs[0].number).toBe(51);
    expect(result.data.recentPrs[0].linkedInitiativeIds).toEqual(["init_a"]);

    // recentCommits sorted committedAt desc.
    expect(result.data.recentCommits).toHaveLength(2);
    expect(result.data.recentCommits[0].sha).toBe("c2");
    expect(result.data.recentCommits[0].linkedInitiativeIds).toEqual(["init_a"]);

    // listOpenPrs is the COMPLETE set (REST, no slot).
    expect(client.listOpenPrs).toHaveBeenCalledWith("inst_1", "acme/payments");
  });

  it("§17.6: openPrCount reflects COMPLETE listOpenPrs set, not the capped display array", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    // 25 open PRs — far more than the ~10 display cap.
    const open25 = Array.from({ length: 25 }, (_, i) =>
      openPr({ number: 300 + i, updatedAt: `2026-05-${(i % 28) + 1}T00:00:00Z` }),
    );
    (client.listOpenPrs as any).mockResolvedValue(open25);
    // 15 merged PRs — also more than the display cap.
    const merged15 = Array.from({ length: 15 }, (_, i) =>
      pr({ number: 400 + i, repo: "acme/payments", updatedAt: `2026-05-${(i % 28) + 1}T00:00:00Z` }),
    );
    (client.searchPrs as any).mockResolvedValue(merged15);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // §17.6 regression guard: openPrCount must equal the COMPLETE listOpenPrs
    // count (25), not the display slice. This catches a regression that fed the
    // capped/display arrays into computeVelocity — recentPrs holds at most 10
    // *merged* PRs (state !== "open"), so such a regression would yield
    // openPrCount 0, failing this assertion.
    expect(result.data.velocity.openPrCount).toBe(25);
    // Display array is capped regardless of the true counts.
    expect(result.data.recentPrs.length).toBeLessThanOrEqual(10);
  });

  it("rate-limit (searchPrs throws 403 + ratelimit) → unavailable (short-circuit)", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockRejectedValue(octokitError(403, { "x-ratelimit-remaining": "0" }));
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
  });

  it("windowDays default 14 → since/mergedSince ~14 days ago", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const before = Date.now();
    await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);
    const after = Date.now();

    const expectedMin = before - 14 * 24 * 60 * 60 * 1000;
    const expectedMax = after - 14 * 24 * 60 * 60 * 1000;

    const searchCall = (client.searchPrs as any).mock.calls[0][1];
    const mergedSinceMs = new Date(searchCall.mergedSince).getTime();
    expect(mergedSinceMs).toBeGreaterThanOrEqual(expectedMin - 1000);
    expect(mergedSinceMs).toBeLessThanOrEqual(expectedMax + 1000);
    expect(searchCall.state).toBe("merged");

    const commitCall = (client.listCommits as any).mock.calls[0][1];
    const sinceMs = new Date(commitCall.since).getTime();
    expect(sinceMs).toBeGreaterThanOrEqual(expectedMin - 1000);
    expect(sinceMs).toBeLessThanOrEqual(expectedMax + 1000);
  });

  it("listInstallationRepos throws non-rate-limit → fail-closed (active repo not fetched)", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockRejectedValue(octokitError(500));

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Still listed (user's own mapping), but fail-closed → no activity fetched.
    expect(result.data.linkedRepos).toHaveLength(1);
    expect(client.listOpenPrs).not.toHaveBeenCalled();
    expect(result.data.velocity.openPrCount).toBe(0);
  });

  it("listInstallationRepos rate-limited → unavailable short-circuit", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockRejectedValue(
      octokitError(403, { "x-ratelimit-remaining": "0" }),
    );

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
    expect(client.listOpenPrs).not.toHaveBeenCalled();
  });

  it("per-repo non-rate-limit error → that repo skipped (best-effort), others continue", async () => {
    (storage.getInitiative as any).mockResolvedValue(initiative());
    (storage.getMappingsForInitiative as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments", status: "active" }),
      mapping({ repoFullName: "acme/billing", status: "active" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      { id: 1, full_name: "acme/payments", private: true, default_branch: "main" },
      { id: 2, full_name: "acme/billing", private: true, default_branch: "main" },
    ]);
    // payments fails with 404; billing succeeds.
    (client.listOpenPrs as any).mockImplementation((_inst: string, repo: string) => {
      if (repo === "acme/payments") return Promise.reject(octokitError(404));
      return Promise.resolve([openPr({ number: 500 })]);
    });
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getInitiativeGithubActivity({ initiativeId: "init_1" }, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // billing's single open PR counted; payments skipped.
    expect(result.data.velocity.openPrCount).toBe(1);
  });
});
