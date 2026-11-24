// Unit suite for the weekly detector pass. Storage is mocked, reads are canned
// through the engine's deps seam (runSourceReads), the readers themselves are
// the real defaultBuildReaders, so no live GitHub, Linear or Jira call is made.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { IssueItem, SourceRead, SourceReader, WorkspaceReadBundle } from "../signal-reads";

const m = vi.hoisted(() => ({
  getWorkspace: vi.fn(),
  getWorkspaceIntegrations: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
  recentInsightExists: vi.fn(),
  createPulseInsight: vi.fn(),
  narrateCards: vi.fn(),
  checkTokenBudget: vi.fn(),
  consumeTokens: vi.fn(),
  getModelClient: vi.fn(),
}));

vi.mock("../../../storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../storage")>()),
  getWorkspace: m.getWorkspace,
  getWorkspaceIntegrations: m.getWorkspaceIntegrations,
  getGithubInstallationByWorkspace: m.getGithubInstallationByWorkspace,
  recentInsightExists: m.recentInsightExists,
  createPulseInsight: m.createPulseInsight,
}));
vi.mock("../narrate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../narrate")>()),
  narrateCards: m.narrateCards,
}));
vi.mock("../../billing/token-tracker", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../billing/token-tracker")>()),
  checkTokenBudget: m.checkTokenBudget,
  consumeTokens: m.consumeTokens,
}));
vi.mock("../../ai/provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../ai/provider")>()),
  getModelClient: m.getModelClient,
}));

import { runDetectorPass } from "./rerun";

const WS = "ws-rerun-unit";
const NOW = new Date("2026-11-16T01:00:00Z"); // a Monday
const recent = new Date(NOW.getTime() - 2 * 86_400_000).toISOString();

/** `n` open issues in one project, the first `unowned` of them with no assignee. */
function open(prefix: string, n: number, opts: { unowned?: number; projectId?: string; projectName?: string | null } = {}): IssueItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i}`,
    assignee: i < (opts.unowned ?? 0) ? null : "sam",
    state: "open",
    closedOrMerged: false,
    updatedAt: recent,
    // Without a projectId each issue is its own project, so nothing reads as stale.
    projectId: opts.projectId ?? `${prefix}-own-${i}`,
    projectName: opts.projectName ?? null,
  }));
}
const ok = (source: string, issues: IssueItem[], extra: Partial<SourceRead> = {}): SourceRead => ({ source, read: "ok", issues, ...extra });

let lastReaders: SourceReader[] = [];
function reads(...sources: SourceRead[]) {
  return vi.fn(async (readers: SourceReader[], opts: { now: Date }): Promise<WorkspaceReadBundle> => {
    lastReaders = readers;
    return { now: opts.now, sources: Object.fromEntries(sources.map((s) => [s.source, s])) };
  });
}

/** Rows the pass wrote, checked for dashes on the way out. */
function written() {
  const rows = m.createPulseInsight.mock.calls.map((c) => c[0]);
  for (const r of rows) expect(`${r.title} ${r.description}`).not.toMatch(/[\u2013\u2014]/);
  return rows;
}

beforeEach(() => {
  vi.clearAllMocks();
  lastReaders = [];
  m.getWorkspace.mockResolvedValue({ id: WS, paceEnabled: true });
  m.getWorkspaceIntegrations.mockResolvedValue([
    { id: "i-lin", workspaceId: WS, integrationType: "linear", status: "active", substrate: "native", configuration: null },
  ]);
  m.getGithubInstallationByWorkspace.mockResolvedValue({ installationId: "77", accountLogin: "acme", accountType: "Organization" });
  m.recentInsightExists.mockResolvedValue(false);
  m.createPulseInsight.mockResolvedValue([{ id: "row" }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("runDetectorPass", () => {
  it("raises the unowned and the top stale project as workspace insights, with the exact copy", async () => {
    const runSourceReads = reads(
      // payments-api: 23 open, 5 unowned, nothing closed in a closed read we trust.
      ok("github", open("gh", 23, { unowned: 5, projectId: "payments-api", projectName: "payments-api" }), { closedItemsRead: true }),
      // A smaller stale Linear project: not the top one.
      ok("linear", open("lin", 17, { unowned: 7, projectId: "pj1", projectName: "Web" })),
    );

    const result = await runDetectorPass(WS, NOW, { runSourceReads });

    expect(result).toEqual({ raised: 2 });
    expect(written()).toEqual([
      {
        workspaceId: WS,
        insightType: "risk",
        title: "12 of 40 open issues in GitHub and Linear have no owner",
        description: "From your connected GitHub and Linear. Pace counts again every Monday.",
        severity: "low", // 12 of 40 is under half
        relatedEntityType: "workspace",
        relatedEntityId: WS,
      },
      {
        workspaceId: WS,
        insightType: "velocity_change",
        title: "23 items in payments-api moved in the last 14 days and none closed",
        description: "From GitHub. Pace counts again every Monday.",
        severity: "medium", // 23 items is at least half the detector's scale
        relatedEntityType: "workspace",
        relatedEntityId: WS,
      },
    ]);
    expect(m.recentInsightExists.mock.calls).toEqual([[WS, WS, "risk"], [WS, WS, "velocity_change"]]);
    expect(runSourceReads.mock.calls[0][1]).toEqual({ now: NOW });
    // No model, no tokens.
    expect(m.narrateCards).not.toHaveBeenCalled();
    expect(m.getModelClient).not.toHaveBeenCalled();
    expect(m.checkTokenBudget).not.toHaveBeenCalled();
    expect(m.consumeTokens).not.toHaveBeenCalled();
  });

  it("says has for one unowned issue, and names three sources with a comma and an and", async () => {
    await runDetectorPass(WS, NOW, { runSourceReads: reads(ok("jira", open("j", 6, { unowned: 1 }))) });
    expect(written().map((r) => [r.title, r.description])).toEqual([
      ["1 of 6 open issues in Jira has no owner", "From your connected Jira. Pace counts again every Monday."],
    ]);

    m.createPulseInsight.mockClear();
    await runDetectorPass(WS, NOW, {
      runSourceReads: reads(ok("github", open("g", 2, { unowned: 2 })), ok("linear", open("l", 2)), ok("jira", open("j", 2))),
    });
    expect(written().map((r) => r.title)).toEqual(["2 of 6 open issues in GitHub, Linear and Jira have no owner"]);
  });

  it("names the source when the stale project has no name", async () => {
    await runDetectorPass(WS, NOW, { runSourceReads: reads(ok("linear", open("l", 23, { projectId: "pj9" }))) });
    expect(written().map((r) => [r.title, r.description])).toEqual([
      ["23 items in one Linear project moved in the last 14 days and none closed", "From Linear. Pace counts again every Monday."],
    ]);
  });

  it("raises nothing from a failed source", async () => {
    const failed: SourceRead = { source: "linear", read: "failed", issues: open("l", 23, { unowned: 23, projectId: "pj1" }) };
    expect(await runDetectorPass(WS, NOW, { runSourceReads: reads(failed) })).toEqual({ raised: 0 });
    expect(m.createPulseInsight).not.toHaveBeenCalled();
  });

  it("raises nothing and reads nothing when Pace is switched off for the workspace", async () => {
    m.getWorkspace.mockResolvedValue({ id: WS, paceEnabled: false });
    const runSourceReads = reads(ok("linear", open("l", 23, { unowned: 23, projectId: "pj1" })));
    expect(await runDetectorPass(WS, NOW, { runSourceReads })).toEqual({ raised: 0 });
    expect(runSourceReads).not.toHaveBeenCalled();
    expect(m.createPulseInsight).not.toHaveBeenCalled();
  });

  it("raises nothing at onboarding's 0.5 confidence (1 of 2 issues)", async () => {
    expect(await runDetectorPass(WS, NOW, { runSourceReads: reads(ok("linear", open("l", 2, { unowned: 1 }))) })).toEqual({ raised: 0 });
    expect(m.createPulseInsight).not.toHaveBeenCalled();
  });

  it("skips a type already raised for the workspace inside the dedup window", async () => {
    m.recentInsightExists.mockImplementation(async (_ws: string, _entity: string, type: string) => type === "risk");
    const result = await runDetectorPass(WS, NOW, {
      runSourceReads: reads(ok("linear", open("l", 23, { unowned: 23, projectId: "pj1", projectName: "Web" }))),
    });
    expect(result).toEqual({ raised: 1 });
    expect(written().map((r) => r.insightType)).toEqual(["velocity_change"]);
  });

  it("builds only the GitHub and native Linear and Jira readers: no PostHog, Stripe, Composio or agentic one", async () => {
    vi.stubEnv("PACE_AGENTIC_METRIC_READ_ENABLED", "true");
    m.getWorkspaceIntegrations.mockResolvedValue([
      { integrationType: "linear", status: "active", substrate: "native", configuration: null },
      { integrationType: "jira", status: "disconnected", substrate: "native", configuration: null },
      { integrationType: "jira", status: "active", substrate: "composio", configuration: null },
      // Rows from before the substrate column backfilled to native.
      { integrationType: "posthog", status: "active", substrate: "native", configuration: { posthogProjectId: "42" } },
      { integrationType: "stripe", status: "active", substrate: "native", configuration: null },
    ]);
    await runDetectorPass(WS, NOW, { runSourceReads: reads() });
    expect(lastReaders.map((r) => (r as unknown as { sourceName: string }).sourceName)).toEqual(["github", "linear"]);
  });
});
