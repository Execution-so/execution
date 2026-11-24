// server/lib/onboarding/detectors/rerun.ts
//
// The weekly detector pass: the two onboarding detectors about external work
// (unownedWork, staleHighActivity) run again over the workspace's connected
// GitHub, Linear and Jira, and land as workspace level Pace insights.
// Every tier and self-host. No model call, no tokens. Every read is a discrete
// pool op or an outside call, never inside a transaction (the pool rule).

import {
  defaultBuildReaders,
  DETECTOR_WINDOW_DAYS,
  DETECTOR_MIN_ACTIVITY,
  prettySourceLabel,
  type SignalEngineDeps,
} from "../signal-engine";
import { runSourceReads } from "../signal-reads";
import { detectUnownedWork } from "./unowned-work";
import { detectStaleHighActivity } from "./stale-high-activity";
import type { CandidateSignal } from "./types";
import {
  getWorkspace,
  getWorkspaceIntegrations,
  getGithubInstallationByWorkspace,
  recentInsightExists,
  createPulseInsight,
} from "../../../storage";

// Above onboarding's 0.5, so "1 of 2 issues" never becomes an insight.
const MIN_CONFIDENCE = 0.6;
// Native rows only: no PostHog or Stripe reader is ever built here.
const NATIVE_ISSUE_TOOLS = ["linear", "jira"];

// ponytail: process-local, one replica; move to withSessionJobLock (server/lib/jobs/lock.ts:52-78) when a second replica lands
const inFlight = new Set<string>();

export async function runDetectorPass(
  workspaceId: string,
  now: Date,
  deps: Partial<Pick<SignalEngineDeps, "buildReaders" | "runSourceReads">> = {},
): Promise<{ raised: number; busy?: true }> {
  // Claimed before the first await, so a second call for this workspace sees it.
  if (inFlight.has(workspaceId)) return { raised: 0, busy: true };
  inFlight.add(workspaceId);
  try {
    return { raised: await pass(workspaceId, now, deps) };
  } finally {
    inFlight.delete(workspaceId);
  }
}

async function pass(
  workspaceId: string,
  now: Date,
  deps: Partial<Pick<SignalEngineDeps, "buildReaders" | "runSourceReads">>,
): Promise<number> {
  const workspace = await getWorkspace(workspaceId);
  if (!workspace?.paceEnabled) return 0;

  const integrations = (await getWorkspaceIntegrations(workspaceId)).filter(
    (i) => i.status === "active" && i.substrate === "native" && NATIVE_ISSUE_TOOLS.includes(i.integrationType),
  );
  const github = (await getGithubInstallationByWorkspace(workspaceId)) ?? null;
  // goalIntents: [] keeps the agentic branch empty even with its flag on.
  const readers = (deps.buildReaders ?? defaultBuildReaders)({ workspaceId, integrations, github, goalIntents: [] });
  if (readers.length === 0) return 0;

  const bundle = await (deps.runSourceReads ?? runSourceReads)(readers, { now });
  const okIssueSources = Object.values(bundle.sources)
    .filter((s) => s.read === "ok" && (s.issues?.length ?? 0) > 0)
    .map((s) => s.source);
  const keep = (c: CandidateSignal) => c.confidence >= MIN_CONFIDENCE;

  const unowned = detectUnownedWork(bundle, { sources: okIssueSources }).find(keep);
  // The detector sorts worst first: the first kept one is the top stale project.
  const stale = detectStaleHighActivity(bundle, {
    windowDays: DETECTOR_WINDOW_DAYS,
    minActivity: DETECTOR_MIN_ACTIVITY,
    sources: okIssueSources,
  }).find(keep);

  const rows = [
    unowned && { insightType: "risk" as const, candidate: unowned, ...unownedCopy(unowned) },
    stale && { insightType: "velocity_change" as const, candidate: stale, ...staleCopy(stale) },
  ];

  let raised = 0;
  for (const row of rows) {
    if (!row) continue;
    if (await recentInsightExists(workspaceId, workspaceId, row.insightType)) continue;
    await createPulseInsight({
      workspaceId,
      insightType: row.insightType,
      title: row.title,
      description: row.description,
      // Never high, so nothing forwards to Slack.
      severity: row.candidate.severity >= 0.5 ? "medium" : "low",
      relatedEntityType: "workspace",
      relatedEntityId: workspaceId,
    });
    raised++;
  }
  return raised;
}

// "GitHub", "GitHub and Linear", "GitHub, Linear and Jira".
function joinSources(sources: string[]): string {
  const labels = sources.map(prettySourceLabel);
  const last = labels.pop() ?? "";
  return labels.length ? `${labels.join(", ")} and ${last}` : last;
}

// Every fact the copy names is one the detector measured; a missing one throws.
function fact(c: CandidateSignal, label: string): number {
  return c.facts.find((f) => f.label === label)!.value;
}

function unownedCopy(c: CandidateSignal): { title: string; description: string } {
  const count = fact(c, "count");
  const from = joinSources(c.sources);
  return {
    title: `${count} of ${fact(c, "denominator")} open issues in ${from} ${count === 1 ? "has" : "have"} no owner`,
    description: `From your connected ${from}. Pace counts again every Monday.`,
  };
}

function staleCopy(c: CandidateSignal): { title: string; description: string } {
  const from = joinSources(c.sources);
  const where = c.subject ?? `one ${from} project`;
  return {
    title: `${fact(c, "activeCount")} items in ${where} moved in the last ${fact(c, "windowDays")} days and none closed`,
    description: `From ${from}. Pace counts again every Monday.`,
  };
}
