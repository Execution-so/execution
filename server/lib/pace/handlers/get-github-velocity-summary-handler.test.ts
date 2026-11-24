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
  listActiveMappingsForWorkspace: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
}));

vi.mock("../../integrations/github-app/client", () => ({
  listInstallationRepos: vi.fn(),
  listOpenPrs: vi.fn(),
  searchPrs: vi.fn(),
  listCommits: vi.fn(),
}));

import { getGithubVelocitySummary } from "./get-github-velocity-summary-handler";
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

const installed = { id: "gh_1", workspaceId: "ws_1", installationId: "inst_1" };

// ── Helpers ───────────────────────────────────────────────────────────────────

function mapping(over: Partial<{
  initiativeId: string;
  installationId: string;
  repoFullName: string;
  status: "active" | "proposed" | "rejected";
  updatedAt: Date;
}> = {}) {
  return {
    initiativeId: over.initiativeId ?? "init_1",
    workspaceId: "ws_1",
    installationId: over.installationId ?? "inst_1",
    repoFullName: over.repoFullName ?? "acme/payments",
    branchPattern: null,
    status: over.status ?? "active",
    updatedAt: over.updatedAt ?? new Date("2026-05-20T00:00:00Z"),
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

function pr(over: Partial<client.GithubPrResult> = {}): client.GithubPrResult {
  return {
    number: over.number ?? 1,
    repo: over.repo ?? "acme/payments",
    title: over.title ?? "Fix bug",
    state: over.state ?? "merged",
    authorLogin: over.authorLogin ?? "dev",
    authorName: over.authorName ?? "Dev",
    draft: over.draft ?? false,
    reviewDecision: over.reviewDecision ?? null,
    createdAt: over.createdAt ?? "2026-05-10T00:00:00Z",
    updatedAt: over.updatedAt ?? "2026-05-15T00:00:00Z",
    mergedAt: over.mergedAt ?? "2026-05-16T00:00:00Z",
    url: over.url ?? "https://github.com/acme/payments/pull/1",
  };
}

function commit(over: Partial<client.GithubCommitResult> = {}): client.GithubCommitResult {
  return {
    sha: over.sha ?? "abc123",
    repo: over.repo ?? "acme/payments",
    message: over.message ?? "Fix the thing",
    authorLogin: over.authorLogin ?? "dev",
    authorName: over.authorName ?? "Dev",
    committedAt: over.committedAt ?? "2026-05-18T00:00:00Z",
    url: over.url ?? "https://github.com/acme/payments/commit/abc123",
  };
}

function installationRepo(fullName: string, id = 1) {
  return { id, full_name: fullName, private: true, default_branch: "main" };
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

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("getGithubVelocitySummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FROZEN_NOW);
    _resetGithubSearchSlotsForTests();
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(installed);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── (1) No installation ───────────────────────────────────────────────────

  it("no installation (getGithubInstallationByWorkspace null) → unavailable", async () => {
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValue(null);
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary({}, baseCtx as any);

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason).toContain("not connected");
    expect(client.listInstallationRepos).not.toHaveBeenCalled();
  });

  // ── (2) Happy path (explicit repos) ──────────────────────────────────────

  it("happy path (explicit repos): one row per accessible repo, velocity computed, linkedInitiativeIds correct", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/billing" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments", 1),
      installationRepo("acme/billing", 2),
    ]);
    // payments: 2 open, 1 merged, 1 commit
    (client.listOpenPrs as any).mockImplementation((_inst: string, repo: string) => {
      if (repo === "acme/payments") return Promise.resolve([openPr({ number: 10 }), openPr({ number: 11 })]);
      if (repo === "acme/billing") return Promise.resolve([openPr({ number: 20 })]);
      return Promise.resolve([]);
    });
    (client.searchPrs as any).mockImplementation((_inst: string, opts: { repo: string }) => {
      if (opts.repo === "acme/payments") return Promise.resolve([pr({ number: 1, repo: "acme/payments" })]);
      if (opts.repo === "acme/billing") return Promise.resolve([pr({ number: 2, repo: "acme/billing" })]);
      return Promise.resolve([]);
    });
    (client.listCommits as any).mockImplementation((_inst: string, opts: { repoFullName: string }) => {
      if (opts.repoFullName === "acme/payments") return Promise.resolve([commit({ sha: "c1" })]);
      if (opts.repoFullName === "acme/billing") return Promise.resolve([]);
      return Promise.resolve([]);
    });

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments", "acme/billing"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(2);

    const paymentsRow = result.data.find((r) => r.repoFullName === "acme/payments")!;
    expect(paymentsRow).toBeDefined();
    expect(paymentsRow.openPrCount).toBe(2);
    expect(paymentsRow.prsMergedInWindow).toBe(1);
    expect(paymentsRow.commitsInWindow).toBe(1);
    expect(paymentsRow.windowDays).toBe(14); // default
    expect(paymentsRow.linkedInitiativeIds).toEqual(["init_a"]);

    const billingRow = result.data.find((r) => r.repoFullName === "acme/billing")!;
    expect(billingRow).toBeDefined();
    expect(billingRow.openPrCount).toBe(1);
    expect(billingRow.linkedInitiativeIds).toEqual(["init_b"]);

    // No truncation on explicit list
    expect(result.truncation).toBeUndefined();
  });

  // ── (3) §17.6 complete-counts ─────────────────────────────────────────────

  it("§17.6: openPrCount reflects COMPLETE listOpenPrs set (25 open PRs)", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
    ]);
    // 25 open PRs — far more than any display cap
    const open25 = Array.from({ length: 25 }, (_, i) =>
      openPr({ number: 300 + i, updatedAt: `2026-05-${(i % 28) + 1}T00:00:00Z` }),
    );
    (client.listOpenPrs as any).mockResolvedValue(open25);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    // §17.6 regression guard: openPrCount must reflect the COMPLETE 25-row set,
    // not a capped slice.
    expect(result.data[0].openPrCount).toBe(25);
  });

  // ── (4) §17.1 auth boundary ───────────────────────────────────────────────

  it("§17.1 auth boundary: active mapping NOT in listInstallationRepos → excluded, no row emitted", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/secret" }), // poisoned — not in real list
      mapping({ initiativeId: "init_b", repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
      // acme/secret is NOT here
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/secret", "acme/payments"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Only the accessible repo gets a row — acme/secret is silently dropped.
    expect(result.data).toHaveLength(1);
    expect(result.data[0].repoFullName).toBe("acme/payments");
    // listOpenPrs / searchPrs / listCommits must NEVER be called for the
    // poisoned repo (it failed the auth boundary → no fetch on any path).
    for (const call of (client.listOpenPrs as any).mock.calls) {
      expect(call[1]).not.toBe("acme/secret");
    }
    for (const call of (client.searchPrs as any).mock.calls) {
      expect(call[1].repo).not.toBe("acme/secret");
    }
    for (const call of (client.listCommits as any).mock.calls) {
      expect(call[1]?.repoFullName).not.toBe("acme/secret");
    }
  });

  // ── (5) §17.7 ordering + cap ──────────────────────────────────────────────

  it("§17.7: >15 searchable repos, repos omitted → exactly 15 rows, ordered by mapping updatedAt desc, truncation hint", async () => {
    // Create 20 repos with known updatedAt timestamps.
    // Repos are named repo0..repo19; their updatedAt is day i from some base.
    const base = new Date("2026-04-01T00:00:00Z").getTime();
    const repoMappings = Array.from({ length: 20 }, (_, i) =>
      mapping({
        initiativeId: `init_${i}`,
        repoFullName: `acme/repo${i}`,
        // repo19 has the newest updatedAt, repo0 the oldest
        updatedAt: new Date(base + i * 24 * 60 * 60 * 1000),
      }),
    );
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue(repoMappings);
    (client.listInstallationRepos as any).mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => installationRepo(`acme/repo${i}`, i + 1)),
    );
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary({}, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // Exactly 15 rows returned.
    expect(result.data).toHaveLength(15);

    // The 15 rows must be the most-recently-updated, in strict descending
    // updatedAt order: repo19, repo18, ..., repo5. (Full-order assertion — a
    // partial-sort bug that merely preserved set membership would fail here.)
    const returnedRepos = result.data.map((r) => r.repoFullName);
    const expectedOrder = Array.from({ length: 15 }, (_, i) => `acme/repo${19 - i}`);
    expect(returnedRepos).toEqual(expectedOrder);

    // No more than 15 repos were fetched.
    expect((client.listOpenPrs as any).mock.calls.length).toBeLessThanOrEqual(15);
    expect((client.searchPrs as any).mock.calls.length).toBeLessThanOrEqual(15);

    // Truncation hint present.
    expect(result.truncation).toBeDefined();
    expect(result.truncation!.returned).toBe(15);
    expect(result.truncation!.hint).toContain("15");
    expect(result.truncation!.hint).toContain("repos");
  });

  it("§17.7: exactly 15 searchable repos → no truncation hint", async () => {
    const repoMappings = Array.from({ length: 15 }, (_, i) =>
      mapping({ initiativeId: `init_${i}`, repoFullName: `acme/repo${i}` }),
    );
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue(repoMappings);
    (client.listInstallationRepos as any).mockResolvedValue(
      Array.from({ length: 15 }, (_, i) => installationRepo(`acme/repo${i}`, i + 1)),
    );
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary({}, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(15);
    expect(result.truncation).toBeUndefined();
  });

  // ── (6) explicit repos with one non-searchable ────────────────────────────

  it("explicit repos: one accessible + one non-searchable → only accessible repo gets a row", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
      // acme/other has a mapping but is not in listInstallationRepos
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
    ]);
    (client.listOpenPrs as any).mockResolvedValue([openPr({ number: 5 })]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments", "acme/other"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0].repoFullName).toBe("acme/payments");
  });

  // ── (7) Rate-limit short-circuit ─────────────────────────────────────────

  it("rate-limit (searchPrs 403 + ratelimit) → unavailable (short-circuit)", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockRejectedValue(
      octokitError(403, { "x-ratelimit-remaining": "0" }),
    );
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments"] },
      baseCtx as any,
    );

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
  });

  it("rate-limit during listInstallationRepos → unavailable, no activity fetched", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockRejectedValue(
      octokitError(403, { "x-ratelimit-remaining": "0" }),
    );

    const result = await getGithubVelocitySummary({}, baseCtx as any);

    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.reason.toLowerCase()).toContain("rate limit");
    expect(client.listOpenPrs).not.toHaveBeenCalled();
  });

  // ── (8) windowDays clamp ─────────────────────────────────────────────────

  it("windowDays >90 clamped to 90; row reflects clamped value", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments"], windowDays: 200 },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0].windowDays).toBe(90);
  });

  it("windowDays <1 clamped to 1; row reflects clamped value", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments"], windowDays: 0 },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data[0].windowDays).toBe(1);
  });

  // ── (9) per-repo best-effort skip ────────────────────────────────────────

  it("per-repo non-rate-limit error → that repo skipped, others continue", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/billing" }),
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments", 1),
      installationRepo("acme/billing", 2),
    ]);
    // payments fails with 404; billing succeeds
    (client.listOpenPrs as any).mockImplementation((_inst: string, repo: string) => {
      if (repo === "acme/payments") return Promise.reject(octokitError(404));
      return Promise.resolve([openPr({ number: 50 })]);
    });
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments", "acme/billing"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Only billing's row exists — payments was skipped.
    expect(result.data).toHaveLength(1);
    expect(result.data[0].repoFullName).toBe("acme/billing");
    expect(result.data[0].openPrCount).toBe(1);
  });

  // ── (10) linkedInitiativeIds multiple mappings ────────────────────────────

  it("repo linked to multiple initiatives → linkedInitiativeIds contains all of them", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ initiativeId: "init_a", repoFullName: "acme/payments" }),
      mapping({ initiativeId: "init_b", repoFullName: "acme/payments" }), // same repo, different initiative
    ]);
    (client.listInstallationRepos as any).mockResolvedValue([
      installationRepo("acme/payments"),
    ]);
    (client.listOpenPrs as any).mockResolvedValue([]);
    (client.searchPrs as any).mockResolvedValue([]);
    (client.listCommits as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // One row for the repo (de-duped), but linkedInitiativeIds has both.
    expect(result.data).toHaveLength(1);
    expect(result.data[0].linkedInitiativeIds.sort()).toEqual(["init_a", "init_b"]);
  });

  // ── (11) listInstallationRepos non-rate-limit error → fail-closed ─────────

  it("listInstallationRepos throws non-rate-limit → fail-closed (repo not fetched, ok result)", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([
      mapping({ repoFullName: "acme/payments" }),
    ]);
    (client.listInstallationRepos as any).mockRejectedValue(octokitError(500));

    const result = await getGithubVelocitySummary(
      { repos: ["acme/payments"] },
      baseCtx as any,
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Fail-closed: no repos pass the boundary → no rows.
    expect(result.data).toHaveLength(0);
    expect(client.listOpenPrs).not.toHaveBeenCalled();
  });

  // ── (12) empty workspace (no mappings) ────────────────────────────────────

  it("no active mappings in workspace → ok with empty data", async () => {
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValue([]);
    (client.listInstallationRepos as any).mockResolvedValue([]);

    const result = await getGithubVelocitySummary({}, baseCtx as any);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(0);
    expect(client.listOpenPrs).not.toHaveBeenCalled();
  });
});
