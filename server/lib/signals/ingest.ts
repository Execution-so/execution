import { upsertWorkspaceSignal, getGithubInstallationByWorkspace, getAllActiveWorkspaces } from "../../storage";
import { countMergedPrs } from "../integrations/github-app/client";
import { dimensionsHash } from "./dimensions-hash";
import { ingestAppSignals } from "../../edition-apps";
import { isSignalFabricEnabled } from "./signal-fabric-flag";

function startOfUtcDay(d = new Date()): Date { const x = new Date(d); x.setUTCHours(0, 0, 0, 0); return x; }

// Workspaces with an ingest in flight. A second call (a connect rescan landing
// during the nightly run) returns busy, so the propose pass's check then insert
// never runs twice at once.
// ponytail: process-local, one replica; move to withSessionJobLock (server/lib/jobs/lock.ts:52-78) when a second replica lands
const ingesting = new Set<string>();

/**
 * Pull + normalize + store signals for one workspace. Tier-1 (no LLM). The free
 * edition writes GitHub's merged-PRs signal; the paid edition adds the
 * connected Composio apps, tracked metrics, value-feed proposals and the
 * customer-signal contradiction detector (edition-apps).
 */
export async function ingestSignalsForWorkspace(
  workspaceId: string,
): Promise<{ ingested: number; failed: number; skipped: number; busy?: true }> {
  if (ingesting.has(workspaceId)) return { ingested: 0, failed: 0, skipped: 0, busy: true };
  ingesting.add(workspaceId);
  try {
    const observedAt = startOfUtcDay();
    // Native GitHub (F2): before the paid propose pass so tonight's value is proposable tonight.
    const github = await ingestGithubSignals(workspaceId, observedAt);
    const apps = await ingestAppSignals(workspaceId, observedAt);
    return {
      ingested: github.ingested + apps.ingested,
      failed: github.failed + apps.failed,
      skipped: apps.skipped,
    };
  } finally {
    ingesting.delete(workspaceId);
  }
}

/** 01:00 UTC: the 04:00 nightly brain then reads today's signals. */
export const SENSES_HOUR_UTC = 1;

/** The first `hour`:00 UTC strictly after `now`. Every daily job in server/index.ts schedules with it. */
export function nextUtcRun(now: Date, hour: number): Date {
  const next = new Date(now);
  next.setUTCHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/** One workspace: ingest when the fabric flag is on, then the detector pass when asked. Never throws. */
async function senseWorkspace(workspaceId: string, now: Date, detect: boolean): Promise<{ ingested: number; raised: number }> {
  let ingested = 0, raised = 0;
  if (isSignalFabricEnabled()) {
    try {
      const r = await ingestSignalsForWorkspace(workspaceId);
      ingested = r.ingested;
      if (r.failed > 0 || r.skipped > 0) console.log(`[signals] ingest ${workspaceId}: ${r.failed} failed, ${r.skipped} skipped`);
    } catch (err) {
      console.error(`[signals] ingest failed for ${workspaceId}:`, err);
    }
  }
  if (detect) {
    try {
      // Lazy: keeps the onboarding signal engine out of every module that imports this file.
      const { runDetectorPass } = await import("../onboarding/detectors/rerun");
      raised = (await runDetectorPass(workspaceId, now)).raised;
    } catch (err) {
      console.error(`[signals] detector pass failed for ${workspaceId}:`, err);
    }
  }
  return { ingested, raised };
}

/**
 * The 01:00 UTC job: every workspace's ingest (fabric flag), and on Monday the
 * detector pass, which runs on every tier with or without the flag.
 */
export async function runDailySenses(now: Date): Promise<void> {
  const detect = now.getUTCDay() === 1;
  if (!detect && !isSignalFabricEnabled()) return;
  const workspaces = await getAllActiveWorkspaces();
  let ingested = 0, raised = 0;
  for (let i = 0; i < workspaces.length; i++) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 2000)); // pool safety between workspaces
    const r = await senseWorkspace(workspaces[i].id, now, detect);
    ingested += r.ingested; raised += r.raised;
  }
  console.log(`[signals] daily senses: ${ingested} ingested, ${raised} raised across ${workspaces.length} workspaces`);
}

/** After a connect: rescan that workspace now. Fire and forget, never throws, never awaited by the connect answer. */
export function rescanWorkspace(workspaceId: string): void {
  void senseWorkspace(workspaceId, new Date(), true);
}

/**
 * F2 (2026-10-14): native GitHub App writes github_prs_merged_7d, one row per
 * UTC day. No installation writes nothing; any error (lookup or GitHub) is
 * counted and logged and writes nothing, so a failure never becomes a 0 and
 * never blocks the propose pass.
 */
async function ingestGithubSignals(
  workspaceId: string,
  observedAt: Date,
): Promise<{ ingested: number; failed: number }> {
  try {
    const install = await getGithubInstallationByWorkspace(workspaceId);
    if (!install) return { ingested: 0, failed: 0 };
    const value = await countMergedPrs(install.installationId, {
      accountLogin: install.accountLogin,
      accountType: install.accountType,
    });
    const dimensions = { account: install.accountLogin };
    await upsertWorkspaceSignal({
      workspaceId, source: "github", signalKey: "github_prs_merged_7d",
      value, unit: "count",
      dimensions, dimensionsHash: dimensionsHash(dimensions),
      observedAt, rawRef: null,
    });
    return { ingested: 1, failed: 0 };
  } catch (err) {
    console.error(`[signals] github/github_prs_merged_7d failed for ${workspaceId}:`, err);
    return { ingested: 0, failed: 1 };
  }
}
