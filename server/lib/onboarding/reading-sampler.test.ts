import { isCloud } from "../../test-support/edition";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// vi.hoisted so each mock fn exists before vi.mock factories hoist above the consts.
const {
  upsertWorkspaceSignal,
  getWorkspaceIntegrations,
  getGithubInstallationByWorkspace,
  getIntegrationCatalogRow,
  getRecentWorkspaceSignals,
  dbTransaction,
  countLinearIssues,
  countJiraIssues,
  countWorkspacePrs,
  runComposioRead,
} = vi.hoisted(() => ({
  upsertWorkspaceSignal: vi.fn(),
  getWorkspaceIntegrations: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
  getIntegrationCatalogRow: vi.fn(),
  getRecentWorkspaceSignals: vi.fn(),
  // `db` is mocked so the "no transaction" test can assert db.transaction is NEVER called (M10).
  dbTransaction: vi.fn(),
  countLinearIssues: vi.fn(),
  countJiraIssues: vi.fn(),
  countWorkspacePrs: vi.fn(),
  runComposioRead: vi.fn(),
}));
vi.mock("../../db", () => ({ db: { transaction: dbTransaction } }));
vi.mock("../../storage", () => ({
  upsertWorkspaceSignal,
  getWorkspaceIntegrations,
  getGithubInstallationByWorkspace,
  getIntegrationCatalogRow,
  getRecentWorkspaceSignals,
}));
vi.mock("../integrations/linear-sync", () => ({ countLinearIssues, fetchLinearProjects: vi.fn() }));
vi.mock("../integrations/jira-sync", () => ({ countJiraIssues, fetchJiraProjects: vi.fn() }));
vi.mock("../integrations/github-app/client", () => ({ countWorkspacePrs }));
vi.mock("../integrations/composio/execute", () => ({ runComposioRead }));

import { startReadingRun, getReadingStatus, reconstructStatusFromSignals, buildConnectedToolsBlock, __resetReadingRuns, __awaitReadingRun } from "./reading-sampler";
import type { WorkspaceSignal } from "@shared/schema";

beforeEach(() => {
  vi.clearAllMocks();
  __resetReadingRuns(); // M9 — clear the module-level run map; each test uses a clean idempotency state
  getWorkspaceIntegrations.mockResolvedValue([]);
  getGithubInstallationByWorkspace.mockResolvedValue(undefined);
  getRecentWorkspaceSignals.mockResolvedValue([]);
  // displayNameFor reads the catalog row for a human label; default a Title-Cased stub.
  getIntegrationCatalogRow.mockImplementation(async (key: string) => ({ displayName: key.charAt(0).toUpperCase() + key.slice(1), supportedActions: [] }));
});
afterEach(() => vi.useRealTimers());

describe("startReadingRun — async kickoff (H4)", () => {
  it("returns IMMEDIATELY with state 'running' and all sources 'reading' (does not await the run)", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    // A sampler that never resolves would still NOT block the start return.
    countLinearIssues.mockReturnValue(new Promise(() => {}));
    const initial = await startReadingRun("ws-1");
    expect(initial.state).toBe("running");
    expect(initial.sources[0].status).toBe("reading");
    expect(initial.sources[0].displayName).toBe("Linear"); // resolved from catalog row
  });

  it("a later status poll shows progress as the detached run completes", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockResolvedValue({ issues: 5, projects: 1, issuesCapped: false });
    const initial = await startReadingRun("ws-1");
    expect(initial.state).toBe("running");
    await __awaitReadingRun("ws-1"); // let the detached loop finish
    const after = getReadingStatus("ws-1")!;
    expect(after.state).toBe("done");
    expect(after.sources[0].status).toBe("done");
  });
});

describe("startReadingRun — per-source sampling", () => {
  it("Linear (native): emits issues+projects counts and upserts onboarding_ keys", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockResolvedValue({ issues: 1204, projects: 28, issuesCapped: false });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const status = getReadingStatus("ws-1");
    const linear = status!.sources.find((s) => s.source === "linear")!;
    expect(linear.status).toBe("done");
    expect(linear.countLine).toBe("1,204 issues · 28 projects");
    expect(upsertWorkspaceSignal).toHaveBeenCalledWith(
      expect.objectContaining({ source: "linear", signalKey: "onboarding_linear_issues", value: 1204, unit: "count" }),
    );
  });

  it("Linear cap → '250+ issues' line (NO double count)", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockResolvedValue({ issues: 250, projects: 5, issuesCapped: true });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const line = getReadingStatus("ws-1")!.sources[0].countLine;
    expect(line).toContain("250+ issues");
    expect(line).not.toContain("250 250+"); // the capped count renders the label alone
    expect(line).toBe("250+ issues · 5 projects");
  });

  // Jira's count comes from search/approximate-count, which Atlassian documents
  // as an estimate. The line and the stored label say so.
  it("Jira: the estimated issue count reads 'about N issues', never as an exact number", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "jira", status: "active" }]);
    countJiraIssues.mockResolvedValue({ issues: 1873, projects: 2 });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    expect(getReadingStatus("ws-1")!.sources[0].countLine).toBe("about 1,873 issues · 2 projects");
    expect(upsertWorkspaceSignal).toHaveBeenCalledWith(
      expect.objectContaining({
        signalKey: "onboarding_jira_issues",
        value: 1873,
        dimensions: { label: "about 1,873 issues", capped: true },
      }),
    );
  });

  it("Jira: zero issues stays a plain '0 issues'", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "jira", status: "active" }]);
    countJiraIssues.mockResolvedValue({ issues: 0, projects: 1 });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    expect(getReadingStatus("ws-1")!.sources[0].countLine).toBe("0 issues · 1 projects");
  });

  it("GitHub (App): counts PRs via countWorkspacePrs (NOT searchPrs)", async () => {
    getGithubInstallationByWorkspace.mockResolvedValue({ installationId: "i-1", accountLogin: "acme", accountType: "Organization" });
    countWorkspacePrs.mockResolvedValue(318);
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const gh = getReadingStatus("ws-1")!.sources.find((s) => s.source === "github")!;
    expect(countWorkspacePrs).toHaveBeenCalledWith("i-1", { accountLogin: "acme", accountType: "Organization" });
    expect(gh.countLine).toContain("318 PRs");
  });

  it("GitHub error → 'Connected' (NOT '0 PRs') — countWorkspacePrs throws (H6)", async () => {
    getGithubInstallationByWorkspace.mockResolvedValue({ installationId: "i-1", accountLogin: "acme", accountType: "Organization" });
    countWorkspacePrs.mockRejectedValue(new Error("rate limited"));
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const gh = getReadingStatus("ws-1")!.sources.find((s) => s.source === "github")!;
    expect(gh.status).toBe("connected");
    expect(gh.countLine).toBe("Connected"); // degraded honestly, not a dishonest "0 PRs"
  });

  it("GitHub genuine 0 → '0 PRs (last 6 months)' (honest zero)", async () => {
    getGithubInstallationByWorkspace.mockResolvedValue({ installationId: "i-1", accountLogin: "acme", accountType: "Organization" });
    countWorkspacePrs.mockResolvedValue(0);
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const gh = getReadingStatus("ws-1")!.sources.find((s) => s.source === "github")!;
    expect(gh.status).toBe("done");
    expect(gh.countLine).toContain("0 PRs");
  });

  it("Slack (native): channel count from configuration, zero API calls", async () => {
    getWorkspaceIntegrations.mockResolvedValue([
      { integrationType: "slack", status: "active", configuration: { channels: [{}, {}, {}] } },
    ]);
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const slack = getReadingStatus("ws-1")!.sources.find((s) => s.source === "slack")!;
    expect(slack.countLine).toBe("3 channels");
  });

  it.runIf(isCloud)("Notion (Composio curated): page count via runComposioRead + recipe", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "notion", status: "active" }]);
    getIntegrationCatalogRow.mockResolvedValue({ displayName: "Notion", supportedActions: [{ composioActionName: "NOTION_SEARCH_NOTION_PAGE" }] });
    // Mirror the LIVE NOTION_SEARCH_NOTION_PAGE shape: page objects under `results`,
    // titles nested in the property of type "title" (MEMORY composio-notion-search-response-shape).
    runComposioRead.mockResolvedValue({
      success: true,
      data: {
        results: Array.from({ length: 25 }, (_, i) => ({
          id: `page-${i}`,
          properties: { Name: { type: "title", title: [{ plain_text: `Doc ${i}` }] } },
        })),
      },
    });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    expect(runComposioRead).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "ws-1", catalogKey: "notion", composioActionName: "NOTION_SEARCH_NOTION_PAGE" }),
    );
    const notion = getReadingStatus("ws-1")!.sources.find((s) => s.source === "notion")!;
    expect(notion.status).toBe("done");
    expect(notion.countLine).toBe("25 pages");
    expect(upsertWorkspaceSignal).toHaveBeenCalledWith(
      expect.objectContaining({ source: "notion", signalKey: "onboarding_notion_notion_pages_sampled", value: 25, unit: "count" }),
    );
  });

  it("failure isolation: a throwing source → status 'connected', counts empty, run still done", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockRejectedValue(new Error("linear down"));
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    const status = getReadingStatus("ws-1")!;
    expect(status.state).toBe("done");
    expect(status.sources[0].status).toBe("connected");
    expect(status.sources[0].countLine).toBe("Connected");
  });

  it("per-source timeout: a hung source → zero upsert calls for it AND no count in RunState", async () => {
    vi.useFakeTimers();
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockReturnValue(new Promise(() => {})); // never resolves
    await startReadingRun("ws-1");
    await vi.advanceTimersByTimeAsync(21_000); // > 20s per-source timeout
    await __awaitReadingRun("ws-1");
    const status = getReadingStatus("ws-1")!;
    expect(status.sources[0].status).toBe("connected"); // degraded
    expect(upsertWorkspaceSignal).not.toHaveBeenCalled();
  });

  it.runIf(isCloud)("whole-run 60s bound: sources unreached past the deadline end 'connected', run reaches 'done' (H5)", async () => {
    vi.useFakeTimers();
    // Three sources hang (each burns its full 20s race → 20s, 40s, 60s on the fake clock);
    // by the time the loop reaches the 4th source (slack), Date.now() has hit the 60s run
    // deadline, so slack never starts a fetch — it ends "connected" too. ALL sources end
    // "connected" (the three hung, the fourth never started) and the run still reaches "done".
    getWorkspaceIntegrations.mockResolvedValue([
      { integrationType: "linear", status: "active" },
      { integrationType: "jira", status: "active" },
      { integrationType: "notion", status: "active" },
      { integrationType: "slack", status: "active", configuration: { channels: [{}] } },
    ]);
    getIntegrationCatalogRow.mockResolvedValue({ displayName: "Notion", supportedActions: [{ composioActionName: "NOTION_SEARCH_NOTION_PAGE" }] });
    countLinearIssues.mockReturnValue(new Promise(() => {})); // hangs → 20s race
    countJiraIssues.mockReturnValue(new Promise(() => {}));   // hangs → 20s race
    runComposioRead.mockReturnValue(new Promise(() => {}));   // notion hangs → 20s race
    await startReadingRun("ws-1");
    // Advance well past 60s so the per-source races fire and the run-deadline check trips.
    await vi.advanceTimersByTimeAsync(65_000);
    await __awaitReadingRun("ws-1");
    const status = getReadingStatus("ws-1")!;
    expect(status.state).toBe("done"); // the run completes despite hangs + deadline
    // No source produced counts (hung) or never started (past deadline) → all "connected".
    expect(status.sources.every((s) => s.status === "connected")).toBe(true);
  });

  it.runIf(isCloud)("whole-run bound: a source enumerated AFTER the 60s deadline never starts a fetch (H5)", async () => {
    vi.useFakeTimers();
    getWorkspaceIntegrations.mockResolvedValue([
      { integrationType: "linear", status: "active" }, // hangs → consumes a full 20s race
      { integrationType: "jira", status: "active" },   // hangs → consumes a full 20s race
      { integrationType: "notion", status: "active" }, // hangs → consumes a full 20s race (→ 60s)
    ]);
    getIntegrationCatalogRow.mockResolvedValue({ displayName: "Notion", supportedActions: [{ composioActionName: "NOTION_SEARCH_NOTION_PAGE" }] });
    // github is appended LAST (after the three workspace integrations) via the installation,
    // so it would only run if reached before the 60s deadline.
    getGithubInstallationByWorkspace.mockResolvedValue({ installationId: "i-1", accountLogin: "a", accountType: "User" });
    countLinearIssues.mockReturnValue(new Promise(() => {}));
    countJiraIssues.mockReturnValue(new Promise(() => {}));
    runComposioRead.mockReturnValue(new Promise(() => {}));
    countWorkspacePrs.mockResolvedValue(5);
    await startReadingRun("ws-1");
    await vi.advanceTimersByTimeAsync(65_000);
    await __awaitReadingRun("ws-1");
    // github is enumerated last; after linear+jira+notion each burn 20s (→ 60s) the run deadline
    // has passed before github's turn → no NEW source starts → countWorkspacePrs never called.
    expect(countWorkspacePrs).not.toHaveBeenCalled();
    expect(getReadingStatus("ws-1")!.sources.find((s) => s.source === "github")!.status).toBe("connected");
  });

  it("idempotent: a second call within 10 min returns the existing run (no re-enumeration)", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockResolvedValue({ issues: 5, projects: 1, issuesCapped: false });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    getWorkspaceIntegrations.mockClear();
    await startReadingRun("ws-1");
    expect(getWorkspaceIntegrations).not.toHaveBeenCalled();
  });

  it("idempotency race: two concurrent startReadingRun calls enumerate integrations only once (Fix 2)", async () => {
    // Simulate a slow enumeration: getWorkspaceIntegrations resolves after a tick so
    // the second call arrives while the first is still awaiting the DB read.
    // With the placeholder seeded synchronously before the first await, the second
    // caller hits the TTL guard, finds the placeholder, and returns it without
    // starting a second run.
    let resolveIntegrations!: (v: any[]) => void;
    const slowIntegrations = new Promise<any[]>((resolve) => { resolveIntegrations = resolve; });
    getWorkspaceIntegrations.mockReturnValue(slowIntegrations);
    countLinearIssues.mockResolvedValue({ issues: 3, projects: 1, issuesCapped: false });

    // Fire both calls without awaiting either first.
    const p1 = startReadingRun("ws-concurrent");
    const p2 = startReadingRun("ws-concurrent");

    // Unblock the enumeration so both promises can settle.
    resolveIntegrations([{ integrationType: "linear", status: "active" }]);

    await p1;
    await p2;
    await __awaitReadingRun("ws-concurrent");

    // getWorkspaceIntegrations must have been called exactly once (the second concurrent
    // call found the placeholder and returned early — no double enumeration).
    expect(getWorkspaceIntegrations).toHaveBeenCalledTimes(1);
  });

  it("NEVER wraps persistence in db.transaction (discrete pool ops only) — M10", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    countLinearIssues.mockResolvedValue({ issues: 5, projects: 1, issuesCapped: false });
    await startReadingRun("ws-1");
    await __awaitReadingRun("ws-1");
    expect(upsertWorkspaceSignal).toHaveBeenCalled(); // persists happened
    expect(dbTransaction).not.toHaveBeenCalled();     // but NEVER inside a transaction (IRON RULE)
  });
});

// NOTE: the `reconstructStatusFromSignals` (H8) describe block is NOT in this Task-5 file.
// `reconstructStatusFromSignals` is implemented in Task 6, so its tests (and the matching
// import) are ADDED THERE — see Task 6 Step 3. Do NOT transcribe an H8 block here or the
// Task-5 commit fails `npm run check` with "Cannot find name 'reconstructStatusFromSignals'".

describe("buildConnectedToolsBlock", () => {
  const row = (source: string, signalKey: string, value: number, label: string): WorkspaceSignal =>
    ({ source, signalKey, value, dimensions: { label } } as any);

  it("formats a block from onboarding_ rows grouped by source", () => {
    const block = buildConnectedToolsBlock(
      [row("linear", "onboarding_linear_issues", 1204, "issues"), row("linear", "onboarding_linear_projects", 28, "projects"), row("github", "onboarding_github_prs", 318, "PRs (last 6 months)")],
      new Map([["linear", "Linear"], ["github", "GitHub"]]),
    );
    expect(block).toContain("## Connected tool data (read-only sample)");
    expect(block).toContain("- Linear: 1,204 issues, 28 projects");
    expect(block).toContain("- GitHub: 318 PRs (last 6 months)");
    expect(block).toContain("Do not invent metrics");
  });

  it("a row whose label already carries its number renders the label alone, in the prompt too", () => {
    const capped = (source: string, value: number, label: string): WorkspaceSignal =>
      ({ source, signalKey: `onboarding_${source}_issues`, value, dimensions: { label, capped: true } } as any);
    const block = buildConnectedToolsBlock(
      [capped("linear", 250, "250+ issues"), row("linear", "onboarding_linear_projects", 5, "projects"), capped("jira", 1873, "about 1,873 issues")],
      new Map([["linear", "Linear"], ["jira", "Jira"]]),
    );
    expect(block).toContain("- Linear: 250+ issues, 5 projects");
    expect(block).toContain("- Jira: about 1,873 issues");
    expect(block).not.toContain("250 250+");
    expect(block).not.toContain("1,873 about");
  });

  it("empty rows → empty string (today's behavior)", () => {
    expect(buildConnectedToolsBlock([], new Map())).toBe("");
  });
});

describe("reconstructStatusFromSignals — active-source enumeration (H8)", () => {
  const sig = (source: string, metric: string, value: number, label: string, capped = false): WorkspaceSignal =>
    ({ source, signalKey: `onboarding_${source}_${metric}`, value, dimensions: capped ? { label, capped: true } : { label }, observedAt: new Date() } as any);

  it("includes a connected-but-UNSAMPLED active source as 'connected' (not dropped)", async () => {
    // stripe is active but has NO onboarding_ rows (its sampler failed / no recipe).
    getWorkspaceIntegrations.mockResolvedValue([
      { integrationType: "linear", status: "active" },
      { integrationType: "stripe", status: "active" },
    ]);
    getRecentWorkspaceSignals.mockImplementation(async (_ws: string, opts: { source?: string }) =>
      opts.source === "linear" ? [sig("linear", "issues", 1204, "issues"), sig("linear", "projects", 28, "projects")] : [],
    );
    const status = await reconstructStatusFromSignals("ws-1");
    const stripe = status.sources.find((s) => s.source === "stripe")!;
    expect(stripe.status).toBe("connected");
    expect(stripe.countLine).toBe("Connected");
    expect(status.sources.find((s) => s.source === "linear")!.status).toBe("done");
  });

  it("EXCLUDES a now-disconnected source even if its onboarding_ rows still exist", async () => {
    // Only linear is active now; jira was disconnected but its rows linger in the table.
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    getRecentWorkspaceSignals.mockImplementation(async (_ws: string, opts: { source?: string }) =>
      opts.source === "linear" ? [sig("linear", "issues", 5, "issues")] : [sig("jira", "issues", 99, "issues")],
    );
    const status = await reconstructStatusFromSignals("ws-1");
    expect(status.sources.some((s) => s.source === "jira")).toBe(false); // never reconstructed
    expect(status.sourceCount).toBe(1);
  });

  it("includes the GitHub installation as a source when present", async () => {
    getGithubInstallationByWorkspace.mockResolvedValue({ installationId: "i-1", accountLogin: "acme", accountType: "Organization" });
    getRecentWorkspaceSignals.mockImplementation(async (_ws: string, opts: { source?: string }) =>
      opts.source === "github" ? [sig("github", "prs", 318, "PRs (last 6 months)")] : [],
    );
    const status = await reconstructStatusFromSignals("ws-1");
    const gh = status.sources.find((s) => s.source === "github")!;
    expect(gh.displayName).toBe("GitHub");
    expect(gh.countLine).toContain("318 PRs");
  });

  it("reconstructs a capped issues line cleanly from dimensions.capped", async () => {
    getWorkspaceIntegrations.mockResolvedValue([{ integrationType: "linear", status: "active" }]);
    getRecentWorkspaceSignals.mockResolvedValue([sig("linear", "issues", 250, "250+ issues", true), sig("linear", "projects", 5, "projects")]);
    const status = await reconstructStatusFromSignals("ws-1");
    expect(status.sources[0].countLine).toBe("250+ issues · 5 projects"); // no "250 250+" double count
  });
});
