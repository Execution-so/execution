// server/lib/onboarding/detectors/detectors.test.ts
// Authoritative contract tests for cold-start signal detectors (Task A6).
// Pure: now is injected via bundle.now — never read the clock.

import { describe, it, expect, vi } from "vitest";
import type { WorkspaceReadBundle } from "../signal-reads";
import type { ParsedGoal } from "../goal-interpret";
import { parseGoals } from "../goal-interpret";
import { detectUnownedWork } from "./unowned-work";
import { detectStaleHighActivity } from "./stale-high-activity";
import { detectGoalPace } from "./goal-pace";
import { rankCandidates } from "./registry";
import type { CandidateSignal } from "./types";

const now = new Date("2026-06-14T00:00:00Z");

// ---------------------------------------------------------------------------
// unownedWork — contract tests
// ---------------------------------------------------------------------------

it("unownedWork counts in-flight issues with no assignee + denominator", () => {
  const bundle = {
    now,
    sources: {
      linear: {
        source: "linear",
        read: "ok" as const,
        issues: [
          { id: "1", assignee: null, state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
          { id: "2", assignee: "S", state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
        ],
      },
    },
  } satisfies WorkspaceReadBundle;
  const [c] = detectUnownedWork(bundle, { sources: ["linear"] });
  expect(c).toMatchObject({
    type: "drift",
    detector: "unownedWork",
    facts: expect.arrayContaining([
      { label: "count", value: 1, unit: "issues" },
      { label: "denominator", value: 2, unit: "issues" },
    ]),
  });
});

it("unownedWork returns [] when there are no in-flight issues", () => {
  const bundle = {
    now,
    sources: {
      linear: {
        source: "linear",
        read: "ok" as const,
        issues: [
          { id: "1", assignee: null, state: "done", closedOrMerged: true, updatedAt: "2026-06-10", projectId: "p" },
        ],
      },
    },
  } satisfies WorkspaceReadBundle;
  const result = detectUnownedWork(bundle, { sources: ["linear"] });
  expect(result).toEqual([]);
});

it("unownedWork returns [] when no sources are connected (sources list empty)", () => {
  const bundle = {
    now,
    sources: {},
  } satisfies WorkspaceReadBundle;
  const result = detectUnownedWork(bundle, { sources: ["linear"] });
  expect(result).toEqual([]);
});

it("unownedWork returns [] when all in-flight issues have an assignee", () => {
  const bundle = {
    now,
    sources: {
      linear: {
        source: "linear",
        read: "ok" as const,
        issues: [
          { id: "1", assignee: "Alice", state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
          { id: "2", assignee: "Bob", state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
        ],
      },
    },
  } satisfies WorkspaceReadBundle;
  const result = detectUnownedWork(bundle, { sources: ["linear"] });
  expect(result).toEqual([]);
});

it("unownedWork skips sources with read !== 'ok'", () => {
  const bundle = {
    now,
    sources: {
      linear: {
        source: "linear",
        read: "failed" as const,
        issues: [
          { id: "1", assignee: null, state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
        ],
      },
    },
  } satisfies WorkspaceReadBundle;
  const result = detectUnownedWork(bundle, { sources: ["linear"] });
  expect(result).toEqual([]);
});

it("unownedWork aggregates count + denominator across multiple ok sources", () => {
  const bundle = {
    now,
    sources: {
      linear: {
        source: "linear",
        read: "ok" as const,
        issues: [
          { id: "l1", assignee: null, state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
          { id: "l2", assignee: "S", state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "p" },
        ],
      },
      jira: {
        source: "jira",
        read: "ok" as const,
        issues: [
          { id: "j1", assignee: null, state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "q" },
          { id: "j2", assignee: null, state: "started", closedOrMerged: false, updatedAt: "2026-06-10", projectId: "q" },
          { id: "j3", assignee: "S", state: "done", closedOrMerged: true, updatedAt: "2026-06-10", projectId: "q" },
        ],
      },
    },
  } satisfies WorkspaceReadBundle;
  const [c] = detectUnownedWork(bundle, { sources: ["linear", "jira"] });
  // in-flight: l1,l2,j1,j2 = 4; unowned: l1,j1,j2 = 3
  expect(c.facts).toEqual(
    expect.arrayContaining([
      { label: "count", value: 3, unit: "issues" },
      { label: "denominator", value: 4, unit: "issues" },
    ]),
  );
  expect(c.sources).toEqual(expect.arrayContaining(["linear", "jira"]));
});

// ---------------------------------------------------------------------------
// staleHighActivity — contract tests
// ---------------------------------------------------------------------------

it("staleHighActivity flags projects with high activity but nothing closed in window", () => {
  const issues = Array.from({ length: 8 }, (_, i) => ({
    id: `${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2026-06-12",
    projectId: "p",
  }));
  const bundle = {
    now,
    sources: { linear: { source: "linear", read: "ok" as const, issues } },
  } satisfies WorkspaceReadBundle;
  const [c] = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5 });
  expect(c).toMatchObject({
    type: "drift",
    detector: "staleHighActivity",
    facts: expect.arrayContaining([
      { label: "activeCount", value: 8, unit: "items" },
      { label: "closedCount", value: 0, unit: "items" },
    ]),
  });
});

it("staleHighActivity does NOT flag a project below minActivity", () => {
  const issues = Array.from({ length: 3 }, (_, i) => ({
    id: `${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2026-06-12",
    projectId: "p",
  }));
  const bundle = {
    now,
    sources: { linear: { source: "linear", read: "ok" as const, issues } },
  } satisfies WorkspaceReadBundle;
  const result = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5 });
  expect(result).toEqual([]);
});

it("staleHighActivity does NOT flag a project that has a closed item in window", () => {
  const issues = [
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `open-${i}`,
      assignee: "S",
      state: "started",
      closedOrMerged: false,
      updatedAt: "2026-06-12",
      projectId: "p",
    })),
    { id: "closed-1", assignee: "S", state: "done", closedOrMerged: true, updatedAt: "2026-06-12", projectId: "p" },
  ];
  const bundle = {
    now,
    sources: { linear: { source: "linear", read: "ok" as const, issues } },
  } satisfies WorkspaceReadBundle;
  const result = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5 });
  expect(result).toEqual([]);
});

it("staleHighActivity skips issues with null projectId", () => {
  const issues = Array.from({ length: 8 }, (_, i) => ({
    id: `${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2026-06-12",
    projectId: null,
  }));
  const bundle = {
    now,
    sources: { linear: { source: "linear", read: "ok" as const, issues } },
  } satisfies WorkspaceReadBundle;
  const result = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5 });
  expect(result).toEqual([]);
});

it("staleHighActivity: sources filter leaves a source out", () => {
  // The filter drops a source the caller cannot vouch for. The engine dropped
  // github this way while its reader was open-only; github now reads closed
  // items too (next test), and the filter itself still has to hold.
  const githubIssues = Array.from({ length: 8 }, (_, i) => ({
    id: `gh-${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2026-06-12",
    projectId: "p",
  }));
  const linearIssues = Array.from({ length: 8 }, (_, i) => ({
    id: `lin-${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2026-06-12",
    projectId: "q", // different projectId so it forms its own group
  }));
  const bundle = {
    now,
    sources: {
      github: { source: "github", read: "ok" as const, issues: githubIssues },
      linear: { source: "linear", read: "ok" as const, issues: linearIssues },
    },
  } satisfies WorkspaceReadBundle;

  // With sources: ["linear"] (github excluded), only linear's project group is considered.
  // linear project "q" has 8 open items + 0 closed → flagged.
  // github project "p" has 8 open items + 0 closed → NOT flagged (excluded by sources filter).
  const result = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5, sources: ["linear"] });
  expect(result).toHaveLength(1);
  expect(result[0].sources).toEqual(["linear"]);
  // The github-sourced project "p" must NOT appear in any result
  const githubProjectFlagged = result.some((c) =>
    c.facts.some((f) => f.label === "activeCount") && c.sources.includes("github"),
  );
  expect(githubProjectFlagged).toBe(false);
});

it("staleHighActivity: github takes part once its closed items are read, and only then", () => {
  const open = Array.from({ length: 8 }, (_, i) => ({
    id: `gh-${i}`, assignee: "S", state: "open", closedOrMerged: false, updatedAt: "2026-06-12", projectId: "api",
  }));
  const mergedPr = { id: "pr-1", assignee: null, state: "merged", closedOrMerged: true, updatedAt: "2026-06-13", projectId: "api" };
  const run = (github: Omit<WorkspaceReadBundle["sources"][string], "source" | "read">) =>
    detectStaleHighActivity(
      { now, sources: { github: { source: "github", read: "ok", ...github } } },
      { windowDays: 18, minActivity: 5, sources: ["github"] },
    );

  // Closed items read in full, none in this repo: the claim is one we read.
  const flagged = run({ issues: open, closedItemsRead: true });
  expect(flagged).toHaveLength(1);
  expect(flagged[0].sources).toEqual(["github"]);
  expect(flagged[0].computedClaim).toBe("8 items active, 0 closed in 18 days");

  // A pull request merged in the repo inside the window: nothing to flag.
  expect(run({ issues: [...open, mergedPr], closedItemsRead: true })).toEqual([]);

  // The closed read failed or hit its cap: github is left out, never counted as 0 closed.
  expect(run({ issues: open, closedItemsRead: false })).toEqual([]);
});

it("staleHighActivity: sources filter does not affect linear/jira (closure-readable sources still work)", () => {
  // Confirm that passing sources: ["linear", "jira"] does not break the existing flagging behavior.
  const issues = Array.from({ length: 8 }, (_, i) => ({
    id: `${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2026-06-12",
    projectId: "p",
  }));
  const bundle = {
    now,
    sources: { linear: { source: "linear", read: "ok" as const, issues } },
  } satisfies WorkspaceReadBundle;
  const result = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5, sources: ["linear", "jira"] });
  expect(result).toHaveLength(1);
  expect(result[0].sources).toEqual(["linear"]);
});

it("staleHighActivity carries the first project name it sees as subject, and none when no item names it", () => {
  const issues = Array.from({ length: 8 }, (_, i) => ({
    id: `${i}`, assignee: "S", state: "started", closedOrMerged: false, updatedAt: "2026-06-12", projectId: "p",
    projectName: i === 0 ? null : i === 1 ? "payments-api" : "renamed",
  }));
  const run = (items: typeof issues | Array<Omit<(typeof issues)[number], "projectName">>) =>
    detectStaleHighActivity(
      { now, sources: { linear: { source: "linear", read: "ok", issues: items } } },
      { windowDays: 18, minActivity: 5 },
    );

  expect(run(issues)[0].subject).toBe("payments-api");
  const [unnamed] = run(issues.map(({ projectName: _, ...rest }) => rest));
  expect(unnamed).not.toHaveProperty("subject");
});

it("staleHighActivity skips future-dated issues (clock skew / tz bug)", () => {
  const issues = Array.from({ length: 8 }, (_, i) => ({
    id: `${i}`,
    assignee: "S",
    state: "started",
    closedOrMerged: false,
    updatedAt: "2099-01-01", // far in the future relative to bundle.now
    projectId: "p",
  }));
  const bundle = {
    now,
    sources: { linear: { source: "linear", read: "ok" as const, issues } },
  } satisfies WorkspaceReadBundle;
  const result = detectStaleHighActivity(bundle, { windowDays: 18, minActivity: 5 });
  expect(result).toEqual([]);
});

// ---------------------------------------------------------------------------
// goalPace — contract tests
// ---------------------------------------------------------------------------

it("goalPace emits a RATIO (not pace): current vs stated absolute target", () => {
  const bundle = {
    now,
    sources: {
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "mrr", value: 42000, unit: "usd" }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow ARR to $1M", targetValue: 1_000_000, unit: "usd", direction: "increase", matchedMetric: "mrr" },
  ];
  const [c] = detectGoalPace(bundle, goals);
  expect(c.facts).toEqual(
    expect.arrayContaining([
      { label: "current", value: 42000, unit: "usd" },
      { label: "target", value: 1_000_000, unit: "usd" },
      { label: "pctOfTarget", value: 4, unit: "percent" },
    ]),
  );
  expect(c.type).toBe("signal"); // behind target
});

it("goalPace skips a goal whose matchedMetric is absent from the bundle (fail-closed)", () => {
  const bundle = {
    now,
    sources: {
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "mrr", value: 42000, unit: "usd" }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow WAU to 10k", targetValue: 10_000, unit: "count", direction: "increase", matchedMetric: "wau" },
  ];
  const result = detectGoalPace(bundle, goals);
  expect(result).toEqual([]);
});

it("goalPace type is head_start when current >= target (increase direction)", () => {
  const bundle = {
    now,
    sources: {
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "mrr", value: 1_200_000, unit: "usd" }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow ARR to $1M", targetValue: 1_000_000, unit: "usd", direction: "increase", matchedMetric: "mrr" },
  ];
  const [c] = detectGoalPace(bundle, goals);
  expect(c.type).toBe("head_start");
});

it("goalPace type is head_start when current <= target (decrease direction = already hit goal)", () => {
  const bundle = {
    now,
    sources: {
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "mrr", value: 5, unit: "percent" }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "reduce churn to 10%", targetValue: 10, unit: "percent", direction: "decrease", matchedMetric: "mrr" },
  ];
  const [c] = detectGoalPace(bundle, goals);
  expect(c.type).toBe("head_start");
});

it("goalPace skips goals with targetValue <= 0", () => {
  const bundle = {
    now,
    sources: {
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "mrr", value: 42000, unit: "usd" }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "weird goal", targetValue: 0, unit: "usd", direction: "increase", matchedMetric: "mrr" },
  ];
  const result = detectGoalPace(bundle, goals);
  expect(result).toEqual([]);
});

it("goalPace skips a non-finite metric value (fail-closed, no NaN signal)", () => {
  const bundle = {
    now,
    sources: {
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "mrr", value: NaN, unit: "usd" }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow ARR to $1M", targetValue: 1_000_000, unit: "usd", direction: "increase", matchedMetric: "mrr" },
  ];
  const result = detectGoalPace(bundle, goals);
  expect(result).toEqual([]);
});

it("goalPace prefers a deterministic metric (priority 100) over a validated-agentic one (priority 50) for the same key", () => {
  // Both posthog (deterministic) and amplitude (agentic) report "wau". The
  // detector must pick the deterministic source and attribute the citation to it.
  const bundle = {
    now,
    sources: {
      amplitude: {
        source: "amplitude",
        read: "ok" as const,
        metrics: [{ key: "wau", value: 800, unit: "count", origin: "agentic" as const, priority: 50 }],
      },
      posthog: {
        source: "posthog",
        read: "ok" as const,
        metrics: [{ key: "wau", value: 1200, unit: "count", origin: "deterministic" as const, priority: 100 }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow WAU to 10k", targetValue: 10_000, unit: "count", direction: "increase", matchedMetric: "wau" },
  ];
  const [c] = detectGoalPace(bundle, goals);
  expect(c.sources).toEqual(["posthog"]);
  // The deterministic value (1200), not the agentic one (800), drives the fact.
  expect(c.facts).toEqual(
    expect.arrayContaining([{ label: "current", value: 1200, unit: "count" }]),
  );
});

it("goalPace treats a metric with no priority as deterministic (back-compat: unstamped = 100)", () => {
  // An unstamped metric (legacy deterministic, no priority field) must still win
  // over a validated-agentic one (priority 50).
  const bundle = {
    now,
    sources: {
      amplitude: {
        source: "amplitude",
        read: "ok" as const,
        metrics: [{ key: "wau", value: 800, unit: "count", origin: "agentic" as const, priority: 50 }],
      },
      stripe: {
        source: "stripe",
        read: "ok" as const,
        metrics: [{ key: "wau", value: 1500, unit: "count" }], // no priority — treated as 100
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow WAU to 10k", targetValue: 10_000, unit: "count", direction: "increase", matchedMetric: "wau" },
  ];
  const [c] = detectGoalPace(bundle, goals);
  expect(c.sources).toEqual(["stripe"]);
  expect(c.facts).toEqual(
    expect.arrayContaining([{ label: "current", value: 1500, unit: "count" }]),
  );
});

it("goalPace warns on a tie between two agentic sources but still emits one signal (keeps the first)", () => {
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const bundle = {
    now,
    sources: {
      amplitude: {
        source: "amplitude",
        read: "ok" as const,
        metrics: [{ key: "wau", value: 800, unit: "count", origin: "agentic" as const, priority: 50 }],
      },
      mixpanel: {
        source: "mixpanel",
        read: "ok" as const,
        metrics: [{ key: "wau", value: 900, unit: "count", origin: "agentic" as const, priority: 50 }],
      },
    },
  } satisfies WorkspaceReadBundle;
  const goals: ParsedGoal[] = [
    { raw: "grow WAU to 10k", targetValue: 10_000, unit: "count", direction: "increase", matchedMetric: "wau" },
  ];
  const result = detectGoalPace(bundle, goals);
  expect(result).toHaveLength(1);
  // Keeps the first-encountered agentic source.
  expect(["amplitude", "mixpanel"]).toContain(result[0].sources[0]);
  expect(warnSpy).toHaveBeenCalled();
  warnSpy.mockRestore();
});

// ---------------------------------------------------------------------------
// rankCandidates — contract tests
// ---------------------------------------------------------------------------

it("rankCandidates orders by severity*confidence and guarantees one head_start if present", () => {
  const cands: CandidateSignal[] = [
    { detector: "a", type: "drift", sources: [], facts: [], computedClaim: "", confidence: 0.6, severity: 0.5 },
    { detector: "b", type: "head_start", sources: [], facts: [], computedClaim: "", confidence: 0.9, severity: 0.2 },
  ];
  const ranked = rankCandidates(cands, { cap: 6 });
  expect(ranked.some((c) => c.type === "head_start")).toBe(true);
});

it("rankCandidates caps to cap", () => {
  const cands: CandidateSignal[] = Array.from({ length: 10 }, (_, i) => ({
    detector: `d${i}`,
    type: "drift" as const,
    sources: [],
    facts: [],
    computedClaim: "",
    confidence: 0.5,
    severity: i * 0.1,
  }));
  const ranked = rankCandidates(cands, { cap: 3 });
  expect(ranked.length).toBeLessThanOrEqual(3);
});

it("rankCandidates orders by severity*confidence descending", () => {
  const cands: CandidateSignal[] = [
    { detector: "low", type: "drift", sources: [], facts: [], computedClaim: "", confidence: 0.5, severity: 0.2 },
    { detector: "high", type: "drift", sources: [], facts: [], computedClaim: "", confidence: 0.9, severity: 0.9 },
    { detector: "mid", type: "signal", sources: [], facts: [], computedClaim: "", confidence: 0.7, severity: 0.6 },
  ];
  const ranked = rankCandidates(cands, { cap: 6 });
  expect(ranked[0].detector).toBe("high");
  expect(ranked[ranked.length - 1].detector).toBe("low");
});

it("rankCandidates does not mutate the input array", () => {
  const cands: CandidateSignal[] = [
    { detector: "a", type: "drift", sources: [], facts: [], computedClaim: "", confidence: 0.1, severity: 0.1 },
    { detector: "b", type: "drift", sources: [], facts: [], computedClaim: "", confidence: 0.9, severity: 0.9 },
  ];
  const original = [...cands];
  rankCandidates(cands, { cap: 6 });
  expect(cands[0].detector).toBe(original[0].detector);
});

it("rankCandidates returns [] for empty input", () => {
  expect(rankCandidates([], { cap: 6 })).toEqual([]);
});

it("rankCandidates returns [] when cap is 0", () => {
  const cands: CandidateSignal[] = [
    { detector: "a", type: "head_start", sources: [], facts: [], computedClaim: "", confidence: 0.9, severity: 0.9 },
  ];
  expect(rankCandidates(cands, { cap: 0 })).toEqual([]);
});

// ---------------------------------------------------------------------------
// KEY-SPACE UNIFICATION end-to-end consumption test (Task 9)
// Regression guard: a validated agentic mau metric MUST flow through
// parseGoals → detectGoalPace and produce a signal (not be silently dropped).
// ---------------------------------------------------------------------------

it("KEY-SPACE UNIFICATION (e2e): validated agentic mau metric flows to detectGoalPace signal", () => {
  // An agentic amplitude reader produced a mau ScalarMetric (origin: "agentic", priority: 50).
  // parseGoals must now emit a goal with matchedMetric:"mau" (using the 6-key normalizer),
  // and detectGoalPace must consume it and produce a candidate signal.
  // Before the fix, parseGoals returned [] for "Grow MAU to 10000" + ["mau"]
  // because matchMetric only knew "mrr" and "wau" — mau was silently dropped.
  const bundle: WorkspaceReadBundle = {
    now,
    sources: {
      amplitude: {
        source: "amplitude",
        read: "ok",
        metrics: [{ key: "mau", value: 1240, unit: "count", origin: "agentic", priority: 50 }],
      },
    },
  };
  const goals = parseGoals(["Grow MAU to 10000"], ["mau"]);
  // parseGoals must emit a goal (not []) — this is the unification assertion
  expect(goals).toHaveLength(1);
  expect(goals[0].matchedMetric).toBe("mau");

  const signals = detectGoalPace(bundle, goals);
  // detectGoalPace must find the mau metric and produce a candidate signal
  expect(signals).toHaveLength(1);
  expect(signals[0].sources).toEqual(["amplitude"]);
  expect(signals[0].facts).toEqual(
    expect.arrayContaining([
      { label: "current", value: 1240, unit: "count" },
      { label: "target", value: 10_000, unit: "count" },
    ]),
  );
});
