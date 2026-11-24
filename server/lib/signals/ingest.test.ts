import { isCloud } from "../../test-support/edition";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const getConnectedMock = vi.fn();
const getCatalogRowMock = vi.fn();
const runReadMock = vi.fn();
const upsertMock = vi.fn();
const getTrackedRowsMock = vi.fn();
const healthMock = vi.fn();
vi.mock("../../storage", () => ({
  getConnectedComposioIntegrations: (...a: any[]) => getConnectedMock(...a),
  getIntegrationCatalogRow: (...a: any[]) => getCatalogRowMock(...a),
  upsertWorkspaceSignal: (...a: any[]) => upsertMock(...a),
  getTrackedMetricsForWorkspace: (...a: any[]) => getTrackedRowsMock(...a),
  updateTrackedMetricHealth: (...a: any[]) => healthMock(...a),
  getGithubInstallationByWorkspace: (...a: any[]) => githubInstallMock(...a),
}));
const githubInstallMock = vi.fn();
const mergedPrsMock = vi.fn();
vi.mock("../integrations/github-app/client", () => ({ countMergedPrs: (...a: any[]) => mergedPrsMock(...a) }));
vi.mock("../integrations/composio/execute", () => ({ runComposioRead: (...a: any[]) => runReadMock(...a) }));
const proposeMock = vi.fn(async () => ({ proposed: 0, skipped: 0 }));
vi.mock("./value-feed-proposal", () => ({ proposeValueFeedCheckins: (...a: any[]) => proposeMock(...a) }));
const linkingMock = vi.fn(() => false);
vi.mock("./signal-linking-flag", () => ({ isSignalLinkingEnabled: () => linkingMock() }));
const detectMock = vi.fn(async () => ({ findings: 0, skipped: 0 }));
vi.mock("../drift-radar/cs-contradiction-detector", () => ({ detectCsContradictions: (...a: any[]) => detectMock(...a) }));
const conflictMock = vi.fn(async () => ({ findings: 0, skipped: 0 }));
vi.mock("../drift-radar/source-conflict-detector", () => ({ detectSourceConflicts: (...a: any[]) => conflictMock(...a) }));

// recipes mock — used by the buildArguments seam tests; the main suite sets this
// to the real notion recipe via NOTION_RECIPE_STUB so existing assertions still pass.
const recipesForSourceMock = vi.fn();
vi.mock("./recipes", () => ({ recipesForSource: (...a: any[]) => recipesForSourceMock(...a) }));
// The paid seam reads apps only for a tier with the signals fabric; this workspace has it
// unless a test says otherwise.
const hasFeatureMock = vi.fn(async (_workspaceId: string, _feature: string) => true);
vi.mock("../billing/tier-guard", () => ({ workspaceHasFeature: (...a: [string, string]) => hasFeatureMock(...a) }));

import { ingestSignalsForWorkspace } from "./ingest";

// Inline stub of the real notion recipe (mirrors notion.ts) — avoids importing
// the real module (which the vi.mock above replaces) while keeping assertions stable.
const NOTION_RECIPE_STUB = {
  source: "notion",
  composioActionName: "NOTION_SEARCH_NOTION_PAGE",
  arguments: { query: "" },
  extract(data: Record<string, unknown>) {
    const results = Array.isArray((data as any)?.results) ? (data as any).results : [];
    // rawRef.sampleTitles is always [] in this stub; the real recipe does title-extraction, tested in its own suite.
    return [{ signalKey: "notion_pages_sampled", value: results.length, unit: "pages", rawRef: { sampleTitles: [] } }];
  },
};

const SEEDED = { supportedActions: [{ composioActionName: "NOTION_SEARCH_NOTION_PAGE", requiresApproval: false }] };
beforeEach(() => {
  getConnectedMock.mockReset(); getCatalogRowMock.mockReset(); runReadMock.mockReset(); upsertMock.mockReset();
  getTrackedRowsMock.mockReset(); getTrackedRowsMock.mockResolvedValue([]);
  healthMock.mockReset();
  githubInstallMock.mockReset(); githubInstallMock.mockResolvedValue(undefined);
  mergedPrsMock.mockReset();
  proposeMock.mockClear();
  detectMock.mockClear();
  conflictMock.mockClear();
  linkingMock.mockReturnValue(false);
  getCatalogRowMock.mockResolvedValue(SEEDED);
  hasFeatureMock.mockReset(); hasFeatureMock.mockResolvedValue(true);
  recipesForSourceMock.mockReset();
  // Default: return the notion stub so the pre-existing tests continue to pass.
  recipesForSourceMock.mockImplementation((catalogKey: string) =>
    catalogKey === "notion" ? [NOTION_RECIPE_STUB] : []
  );
});

describe("ingestSignalsForWorkspace", () => {
  it.runIf(isCloud)("runs notion recipe via runComposioRead and upserts a day-bucketed, hashed signal", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "notion" }]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [{ id: "p1", title: "Avalanche Strategy" }] } });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).toHaveBeenCalledWith(expect.objectContaining({ catalogKey: "notion", composioActionName: "NOTION_SEARCH_NOTION_PAGE", arguments: { query: "" } }));
    const [signal] = upsertMock.mock.calls[0];
    expect(signal).toMatchObject({ workspaceId: "ws1", source: "notion", signalKey: "notion_pages_sampled", value: 1 });
    expect(signal.dimensionsHash).toEqual(expect.any(String));
    expect(signal.observedAt.getUTCHours()).toBe(0);
    expect(res).toMatchObject({ ingested: 1, failed: 0, skipped: 0 });
  });
  it.runIf(isCloud)("skips + counts a recipe whose action is not in supportedActions (allowlist guard, D6)", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "notion" }]);
    getCatalogRowMock.mockResolvedValue({ supportedActions: [] });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(upsertMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, skipped: 1 });
  });
  it.runIf(isCloud)("isolates a failed read (counts failed, no throw)", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "notion" }]);
    runReadMock.mockResolvedValue({ success: false, error: "rate limited" });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(upsertMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 1 });
  });
  it("no recipes for the connected app → nothing happens", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "stripe" }]);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 0, skipped: 0 });
  });
});

const TRACKED_ROW = {
  id: "tm1", workspaceId: "ws1", source: "posthog", label: "WAU", signalKey: "tracked_tm1",
  unit: "users", metricKind: "count", semantics: "snapshot", status: "active",
  actionArgs: { project_id: "1", query: { kind: "HogQLQuery", query: "SELECT 1" } },
} as any;
const POSTHOG_CATALOG = { supportedActions: [{ composioActionName: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID", requiresApproval: false }] };

describe("ingestTrackedMetrics (via ingestSignalsForWorkspace)", () => {
  it.runIf(isCloud)("reads an active tracked row, upserts the signal, stamps health ok", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "posthog" }]);
    getCatalogRowMock.mockResolvedValue(POSTHOG_CATALOG);
    getTrackedRowsMock.mockResolvedValue([TRACKED_ROW]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [[42]] } });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).toHaveBeenCalledWith(expect.objectContaining({
      catalogKey: "posthog",
      composioActionName: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID",
      arguments: TRACKED_ROW.actionArgs, // verbatim, D4
    }));
    const [signal] = upsertMock.mock.calls[0];
    expect(signal).toMatchObject({ workspaceId: "ws1", source: "posthog", signalKey: "tracked_tm1", value: 42, unit: "users" });
    expect(healthMock).toHaveBeenCalledWith("tm1", expect.objectContaining({ lastStatus: "ok", lastValue: 42 }));
    expect(res.ingested).toBe(1);
  });
  it.runIf(isCloud)("failed read → health failed + lastError, NO signal", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "posthog" }]);
    getCatalogRowMock.mockResolvedValue(POSTHOG_CATALOG);
    getTrackedRowsMock.mockResolvedValue([TRACKED_ROW]);
    runReadMock.mockResolvedValue({ success: false, error: "rate limited" });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(upsertMock).not.toHaveBeenCalled();
    expect(healthMock).toHaveBeenCalledWith("tm1", expect.objectContaining({ lastStatus: "failed", lastError: expect.stringContaining("rate limited") }));
    expect(res.failed).toBe(1);
  });
  it.runIf(isCloud)("non-scalar response → fail-closed: health failed, NEVER a 0 signal (Notion lesson)", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "posthog" }]);
    getCatalogRowMock.mockResolvedValue(POSTHOG_CATALOG);
    getTrackedRowsMock.mockResolvedValue([TRACKED_ROW]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [[1], [2]] } });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(upsertMock).not.toHaveBeenCalled();
    expect(healthMock).toHaveBeenCalledWith("tm1", expect.objectContaining({ lastStatus: "failed" }));
    expect(res.failed).toBe(1);
  });
  it.runIf(isCloud)("tracked source not connected → skipped, no read", async () => {
    getConnectedMock.mockResolvedValue([]);
    getTrackedRowsMock.mockResolvedValue([TRACKED_ROW]);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(res.skipped).toBeGreaterThanOrEqual(1);
  });
  it.runIf(isCloud)("action missing from supportedActions → allowlist skip (D6)", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "posthog" }]);
    getCatalogRowMock.mockResolvedValue({ supportedActions: [] });
    getTrackedRowsMock.mockResolvedValue([TRACKED_ROW]);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(res.skipped).toBeGreaterThanOrEqual(1);
  });
  it.runIf(isCloud)("propose pass runs only when linking flag is on", async () => {
    getConnectedMock.mockResolvedValue([]);
    await ingestSignalsForWorkspace("ws1");
    expect(proposeMock).not.toHaveBeenCalled();
    linkingMock.mockReturnValue(true);
    await ingestSignalsForWorkspace("ws1");
    expect(proposeMock).toHaveBeenCalledWith("ws1");
  });
  it.runIf(isCloud)("C4 pass isolation: thrown proposeValueFeedCheckins does not block detectCsContradictions", async () => {
    // Both passes are L2-gated and each is wrapped in its own try/catch (codex C4).
    getConnectedMock.mockResolvedValue([]);
    linkingMock.mockReturnValue(true);
    proposeMock.mockRejectedValueOnce(new Error("propose exploded"));
    detectMock.mockResolvedValue({ findings: 1, skipped: 0 });

    // Should not throw despite proposeMock rejecting.
    const res = await ingestSignalsForWorkspace("ws1");

    // propose was attempted
    expect(proposeMock).toHaveBeenCalledWith("ws1");
    // detector was also called despite propose crash
    expect(detectMock).toHaveBeenCalledWith("ws1");
    // ingest result is clean (neither pass failure is counted as ingest failure)
    expect(res).toMatchObject({ ingested: 0, failed: 0 });
  });
  it.runIf(isCloud)("source conflict detector runs after the CS detector when linking is on, and a crash in either leaves the other and the ingest alone", async () => {
    getConnectedMock.mockResolvedValue([]);
    await ingestSignalsForWorkspace("ws1");
    expect(conflictMock).not.toHaveBeenCalled();

    linkingMock.mockReturnValue(true);
    detectMock.mockRejectedValueOnce(new Error("cs detector exploded"));
    const res = await ingestSignalsForWorkspace("ws1");
    expect(conflictMock).toHaveBeenCalledWith("ws1");
    expect(detectMock.mock.invocationCallOrder[0]).toBeLessThan(conflictMock.mock.invocationCallOrder[0]);
    expect(res).toMatchObject({ ingested: 0, failed: 0 });

    conflictMock.mockRejectedValueOnce(new Error("source conflict detector exploded"));
    await expect(ingestSignalsForWorkspace("ws1")).resolves.toMatchObject({ ingested: 0, failed: 0 });
  });
});

// ---------------------------------------------------------------------------
// buildArguments seam (CS chapter 2A)
// ---------------------------------------------------------------------------
describe("buildArguments seam (CS chapter 2A)", () => {
  const BASE_RECIPE = {
    source: "notion",
    composioActionName: "NOTION_SEARCH_NOTION_PAGE",
    arguments: { query: "baseline" },
    extract: () => [],
  };

  beforeEach(() => {
    // top-level beforeEach already provides: getCatalogRowMock → SEEDED, getTrackedRowsMock → []
    getConnectedMock.mockResolvedValue([{ integrationType: "notion" }]);
    runReadMock.mockResolvedValue({ success: true, data: {} });
  });

  it.runIf(isCloud)("passes static arguments verbatim when buildArguments is absent (regression)", async () => {
    recipesForSourceMock.mockReturnValue([BASE_RECIPE]);
    await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).toHaveBeenCalledWith(expect.objectContaining({
      arguments: { query: "baseline" },
    }));
  });

  it.runIf(isCloud)("evaluates buildArguments(now) per run and passes its result", async () => {
    const buildArguments = vi.fn(() => ({ query: "created>2026-05-30" }));
    const recipe = { ...BASE_RECIPE, buildArguments };
    recipesForSourceMock.mockReturnValue([recipe]);
    await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).toHaveBeenCalledWith(expect.objectContaining({
      arguments: { query: "created>2026-05-30" },
    }));
    expect(buildArguments).toHaveBeenCalledWith(expect.any(Date), null);
  });

  it.runIf(isCloud)("hands the integration's configuration to buildArguments and the built arguments to extract", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "notion", configuration: { workspaceName: "acme" } }]);
    const buildArguments = vi.fn(() => ({ query: "built" }));
    const extract = vi.fn(() => []);
    recipesForSourceMock.mockReturnValue([{ ...BASE_RECIPE, buildArguments, extract }]);
    await ingestSignalsForWorkspace("ws1");
    expect(buildArguments).toHaveBeenCalledWith(expect.any(Date), { workspaceName: "acme" });
    expect(extract).toHaveBeenCalledWith({}, { query: "built" });
  });

  it.runIf(isCloud)("null arguments count skipped and make no read, never failed", async () => {
    const extract = vi.fn(() => []);
    recipesForSourceMock.mockReturnValue([{ ...BASE_RECIPE, buildArguments: () => null, extract }]);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(extract).not.toHaveBeenCalled();
    expect(upsertMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 0, skipped: 1 });
  });
});

// Spec 4.1: every Business workspace with PostHog connected gets a daily weekly
// active users series, unasked. Runs the real recipe against a mocked read. The
// free copy has no recipes folder, so the recipe is loaded only in the paid one.
describe.runIf(isCloud)("ingestSignalsForWorkspace - PostHog weekly active users", () => {
  const POSTHOG = { integrationType: "posthog", configuration: { posthogProjectId: "150945" } };
  const QUERY_CATALOG = { supportedActions: [{ composioActionName: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID", requiresApproval: false }] };
  let posthogRecipes: unknown[] = [];

  beforeAll(async () => {
    posthogRecipes = (await import("./recipes/posthog")).POSTHOG_RECIPES;
  });
  beforeEach(() => {
    recipesForSourceMock.mockImplementation((k: string) => (k === "posthog" ? posthogRecipes : []));
    getCatalogRowMock.mockResolvedValue(QUERY_CATALOG);
  });

  it("reads the saved project and writes one posthog_wau value", async () => {
    getConnectedMock.mockResolvedValue([POSTHOG]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [[48]] } });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).toHaveBeenCalledWith(expect.objectContaining({
      catalogKey: "posthog",
      composioActionName: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID",
      arguments: expect.objectContaining({ project_id: "150945" }),
    }));
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(upsertMock.mock.calls[0][0]).toMatchObject({
      workspaceId: "ws1", source: "posthog", signalKey: "posthog_wau",
      value: 48, unit: "count", dimensions: { project_id: "150945" },
    });
    expect(res).toMatchObject({ ingested: 1, failed: 0 });
  });

  it("an empty answer writes nothing and counts failed (never a 0)", async () => {
    getConnectedMock.mockResolvedValue([POSTHOG]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [] } });
    const res = await ingestSignalsForWorkspace("ws1");
    expect(upsertMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 1 });
  });

  it("no project picked yet: skipped, no read", async () => {
    getConnectedMock.mockResolvedValue([{ integrationType: "posthog", configuration: null }]);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 0, skipped: 1 });
  });

  it("reads PostHog only for a tier with the signals fabric", async () => {
    getConnectedMock.mockResolvedValue([POSTHOG]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [[48]] } });
    hasFeatureMock.mockResolvedValue(false);
    await ingestSignalsForWorkspace("ws1");
    expect(runReadMock).not.toHaveBeenCalled();
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("asks for the signals fabric, and a tier that has it reads PostHog", async () => {
    getConnectedMock.mockResolvedValue([POSTHOG]);
    runReadMock.mockResolvedValue({ success: true, data: { results: [[48]] } });
    await ingestSignalsForWorkspace("ws1");
    expect(hasFeatureMock).toHaveBeenCalledWith("ws1", "signalsFabric");
    expect(runReadMock).toHaveBeenCalledTimes(1);
  });
});

// F2 (2026-10-14): native GitHub writes one Tier-1 signal per UTC day. No
// installation or a GitHub error writes nothing; a real 0 writes 0.
describe("ingestSignalsForWorkspace - native GitHub merged PRs", () => {
  const INSTALL = { installationId: "inst-1", accountLogin: "acme", accountType: "Organization" };

  it("writes github_prs_merged_7d for a workspace with zero Composio integrations", async () => {
    getConnectedMock.mockResolvedValue([]);
    githubInstallMock.mockResolvedValue(INSTALL);
    mergedPrsMock.mockResolvedValue(14);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(mergedPrsMock).toHaveBeenCalledWith("inst-1", { accountLogin: "acme", accountType: "Organization" });
    expect(upsertMock).toHaveBeenCalledTimes(1);
    const [signal] = upsertMock.mock.calls[0];
    expect(signal).toMatchObject({
      workspaceId: "ws1", source: "github", signalKey: "github_prs_merged_7d",
      value: 14, unit: "count", dimensions: { account: "acme" },
    });
    expect(signal.observedAt.getUTCHours()).toBe(0);
    expect(res).toMatchObject({ ingested: 1, failed: 0 });
  });

  it("writes a real 0 as 0", async () => {
    getConnectedMock.mockResolvedValue([]);
    githubInstallMock.mockResolvedValue(INSTALL);
    mergedPrsMock.mockResolvedValue(0);
    await ingestSignalsForWorkspace("ws1");
    expect(upsertMock.mock.calls[0][0]).toMatchObject({ signalKey: "github_prs_merged_7d", value: 0 });
  });

  it("writes nothing when the workspace has no GitHub installation", async () => {
    getConnectedMock.mockResolvedValue([]);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(mergedPrsMock).not.toHaveBeenCalled();
    expect(upsertMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 0 });
  });

  it.runIf(isCloud)("a GitHub error writes nothing, counts failed, and the propose pass still runs", async () => {
    getConnectedMock.mockResolvedValue([]);
    githubInstallMock.mockResolvedValue(INSTALL);
    mergedPrsMock.mockRejectedValue(new Error("Bad credentials"));
    linkingMock.mockReturnValue(true);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(upsertMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ingested: 0, failed: 1 });
    expect(proposeMock).toHaveBeenCalledWith("ws1");
  });

  it.runIf(isCloud)("an installation lookup error is isolated the same way", async () => {
    getConnectedMock.mockResolvedValue([]);
    githubInstallMock.mockRejectedValue(new Error("pool timeout"));
    linkingMock.mockReturnValue(true);
    const res = await ingestSignalsForWorkspace("ws1");
    expect(res).toMatchObject({ failed: 1 });
    expect(proposeMock).toHaveBeenCalledWith("ws1");
  });
});
