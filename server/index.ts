import "dotenv/config";
import express, { type Request, Response, NextFunction } from "express";
import { securityHeaders } from "./security-headers";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { pool } from "./db";
import { runBootProvisioning } from "./boot-provision";
import { buildApiLogLine } from "./lib/redact";
import { parseReasoningSetting } from "./lib/ai/openai-compat";

import { getAllActiveWorkspaces, calculateAndCreateVelocitySnapshot, expireStaleActions } from "./storage";
import { runProactiveMonitoring } from "./lib/monitoring";
import { runCycleJob } from "./lib/tasks/cycles";
import { runCheckinReminders } from "./lib/checkin-reminders";
import { downgradeAllExpiredTrials } from "./lib/billing/trial-manager";
import { resetWorkspaceTokenBudget, getWorkspaceIntegrations } from "./storage";
import { syncAllLinearInitiatives } from "./lib/integrations/linear-sync";
import { syncAllJiraInitiatives } from "./lib/integrations/jira-sync";
import { runMetricSnapshotJob, pruneOldMetricSnapshots } from "./lib/dashboard/metric-snapshot";
import { runDailySenses, nextUtcRun, SENSES_HOUR_UTC } from "./lib/signals/ingest";
import { pruneWorkspaceSignals } from "./lib/signals/prune";
import { brandBootWarning } from "./lib/brand-boot-check";
import { streamSecretBootProblem } from "./lib/auth/stream-token";
import { hostRedirect } from "./lib/host-redirect";
import { startEditionJobs } from "./edition";
import { startTelemetry } from "./lib/telemetry";
import { loadStoredGithubApp } from "./lib/integrations/github-app/app-registration";
import { BRAND, BRAND_DOMAIN } from "@shared/brand";
import { sharedRoadmapHeaders } from "./routes/shared-roadmaps";

// Fail at boot rather than on the first person's first message to Pace.
{
  const problem = streamSecretBootProblem(process.env.STREAM_TOKEN_SECRET, process.env.NODE_ENV);
  if (problem?.fatal) {
    console.error(`FATAL: ${problem.message}`);
    process.exit(1);
  }
  if (problem) console.warn(`[boot] ${problem.message}`);
}

// T9: the env openai-compat branch falls back to modelIdFor(), i.e. Claude alias
// ids, when the AI_*_MODEL vars are unset - which 404s every request against a
// non-Anthropic server (11A's symptom, on the one branch a workspace policy does
// not cover). Fail fast at boot rather than on the first user's message.
if (process.env.AI_PROVIDER_KIND === "openai-compat") {
  const missing = ["AI_INTERFACE_MODEL", "AI_ENGINE_MODEL"].filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(
      `FATAL: AI_PROVIDER_KIND=openai-compat requires ${missing.join(" and ")}. ` +
      "Without them the server sends Claude model ids to a non-Anthropic endpoint and every request 404s.",
    );
    process.exit(1);
  }
  // Same fail-fast for the per-role reasoning knob: a typo would otherwise throw
  // on the first model call instead of at boot.
  try {
    for (const k of ["AI_INTERFACE_REASONING", "AI_ENGINE_REASONING"]) parseReasoningSetting(k);
  } catch (err) {
    console.error(`FATAL: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

// Brand flip guard: APP_URL (server, runtime) and shared/brand.ts (client,
// build time) must name the same host. Warn, never refuse.
{
  const brandWarning = brandBootWarning(process.env.APP_URL, BRAND_DOMAIN);
  if (brandWarning) console.warn(brandWarning);
}

const app = express();
const httpServer = createServer(app);

// ============================================================================
// SCHEDULED JOBS
// ============================================================================

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function startScheduledJobs() {
  // Local dev: every boot runs all 13 jobs once over every workspace, then
  // repeats (3 of them every 15 minutes). That is what prod needs and what
  // a laptop pointed at the free-tier Neon dev DB (5 GB/month transfer cap)
  // does not. Prod never sets this flag.
  if (process.env.DISABLE_SCHEDULED_JOBS === "true") {
    log("Scheduled jobs disabled (DISABLE_SCHEDULED_JOBS=true)", "scheduler");
    return;
  }
  // Velocity snapshots - run weekly (every 7 days) + once on startup with delay
  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  setTimeout(async () => {
    log("Running initial velocity snapshot calculation...", "scheduler");
    await runVelocitySnapshots();
  }, 60_000); // 60s delay to let server stabilize
  setInterval(runVelocitySnapshots, WEEK_MS);

  // Proactive monitoring - run every 15 minutes + once on startup with delay
  const MONITORING_INTERVAL_MS = 15 * 60 * 1000;
  setTimeout(async () => {
    log("Running initial proactive monitoring...", "scheduler");
    await runMonitoringJob();
  }, 120_000); // 2 min delay to avoid startup connection pressure
  setInterval(runMonitoringJob, MONITORING_INTERVAL_MS);

  // Task cycles: current and next cycle per team, then rollover - every 15 minutes (2.5-min initial delay)
  setTimeout(runCycleJob, 150_000);
  setInterval(runCycleJob, MONITORING_INTERVAL_MS);

  // Check-in reminders - run every 15 minutes (3-min initial delay)
  setTimeout(async () => {
    log("Running initial check-in reminders...", "scheduler");
    await runCheckinRemindersJob();
  }, 180_000);
  setInterval(runCheckinRemindersJob, MONITORING_INTERVAL_MS);

  // Alert digests - run every 15 minutes (4-min initial delay)

  // Agent action expiry - run every 6 hours (6-min initial delay)
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
  setTimeout(async () => {
    log("Running initial agent action expiry...", "scheduler");
    await runExpireStaleActionsJob();
  }, 360_000);
  setInterval(runExpireStaleActionsJob, SIX_HOURS_MS);

  // Daily KR predictions - run every 24 hours (7-min initial delay)

  // Weekly capacity forecasts - run every 7 days (8-min initial delay)

  // Prediction cleanup (>90 days) - run daily (9-min initial delay).
  // NOT every 30 days: Node clamps any setInterval delay above 2^31-1 ms
  // (~24.9 days) to 1 ms, so a 30-day interval re-fires continuously and the
  // DELETE scan runs back-to-back forever. cleanupOldPredictions(90) is
  // idempotent, so a daily run is harmless and keeps the table bounded.

  // Trial expiry - run daily (10-min initial delay)
  setTimeout(async () => {
    log("Running initial trial expiry check...", "scheduler");
    await runTrialExpiryJob();
  }, 600_000);
  setInterval(runTrialExpiryJob, DAY_MS);

  // Token budget reset - run daily (11-min initial delay)
  setTimeout(async () => {
    log("Running initial token budget reset...", "scheduler");
    await runTokenBudgetResetJob();
  }, 660_000);
  setInterval(runTokenBudgetResetJob, DAY_MS);

  // Integration sync (Linear) - run hourly (12-min initial delay)
  const HOUR_MS = 60 * 60 * 1000;
  setTimeout(async () => {
    log("Running initial integration sync...", "scheduler");
    await runIntegrationSyncJob();
  }, 720_000);
  setInterval(runIntegrationSyncJob, HOUR_MS);

  // Nightly dashboard metric snapshot — daily at 02:00 UTC
  // Writes one row per workspace per day to dashboard_metric_snapshots.
  // Drives DriftTrendCard.series + AttentionStrip sparklines.
  scheduleDailyAtUTC(2, async () => {
    log("[metric-snapshot] starting pass", "scheduler");
    await runMetricSnapshotJob();
  });

  // Daily dashboard_metric_snapshots retention prune — runs at 04:00 UTC,
  // after the 02:00 snapshot job and 03:00 narrative job have finished.
  // Deletes rows older than 365d. No-op while the table is younger than
  // the floor; cheap to run daily.
  scheduleDailyAtUTC(4, async () => {
    log("[metric-snapshot-prune] starting", "scheduler");
    try {
      const r = await pruneOldMetricSnapshots();
      log(`[metric-snapshot-prune] deleted=${r.deletedCount}`, "scheduler");
    } catch (err) {
      console.error("[metric-snapshot-prune] failed:", err);
    }
  });

  // Paid edition jobs (alert digests, predictions, Pace narratives and memory,
  // the F3 nightly cycle).
  // Nothing in the public copy.
  startEditionJobs({
    log,
    scheduleDailyAtUTC,
    every(name, firstDelayMs, intervalMs, fn) {
      let running = false;
      const run = async () => {
        if (running) return;
        running = true;
        try {
          await fn();
        } catch (err) {
          console.error(`[scheduler] ${name} failed:`, err);
        } finally {
          running = false;
        }
      };
      setTimeout(() => {
        log(`Running initial ${name}...`, "scheduler");
        void run();
      }, firstDelayMs);
      setInterval(run, intervalMs);
    },
  });

  // The anonymous daily ping from a self-hosted install. Does nothing on Cloud.
  startTelemetry(log);

  // R7 refresh-explore — daily at 06:00 UTC (D12 + spec §5.3)
  // Per workspace × per active integration (linear/jira/clickup/slack):
  //   - probe upstream → diff against integrations.configuration
  //   - emit oauth_probe rows for new surfaces (teams/projects/channels)
  //   - emit pace_learned rows for breaking changes only after 2 consecutive
  //     runs see the same removal (R-7-1 false-positive guard)
  // No LLM; ~15 HTTP calls/workspace/day. Each probe wrapped in a 30s
  // timeout so a hung upstream can't stall the iteration.
  scheduleDailyAtUTC(6, async () => {
    log("[r7] starting refresh-explore pass", "scheduler");
    try {
      const { runRefreshExplore } = await import("./lib/integrations/refresh-explore/orchestrator");
      await runRefreshExplore();
      log("[r7] refresh-explore complete", "scheduler");
    } catch (err) {
      console.error("[r7] refresh-explore failed:", err);
    }
  });

  // Daily senses at 01:00 UTC (Tier-1, no LLM): the signal ingest, dark until
  // PACE_SIGNAL_FABRIC_ENABLED=true, then on Monday the detector pass, every tier.
  scheduleDailyAtUTC(SENSES_HOUR_UTC, () => runDailySenses(new Date()));

  // Daily workspace_signals retention prune, runs at 08:00 UTC, after the
  // 01:00 ingestion job has finished. Deletes rows older than 365d. No-op
  // while the table is younger than the floor; cheap to run daily. Mirrors
  // the dashboard_metric_snapshots prune above (04:00 UTC slot).
  scheduleDailyAtUTC(8, async () => {
    log("[signals-prune] starting", "scheduler");
    try {
      const r = await pruneWorkspaceSignals();
      log(`[signals-prune] deleted=${r.deletedCount}`, "scheduler");
    } catch (err) {
      console.error("[signals-prune] failed:", err);
    }
  });
}

// Schedules `fn` to run once per day at `hour:00:00 UTC`. Reschedules
// itself after every run to avoid drift from setInterval. Job errors are
// caught + logged so they don't kill the loop.
function scheduleDailyAtUTC(hour: number, fn: () => Promise<void>) {
  const computeDelay = () => {
    const now = new Date();
    return nextUtcRun(now, hour).getTime() - now.getTime();
  };
  const run = async () => {
    try {
      await fn();
    } catch (e) {
      console.error("[scheduler] daily job failed:", e);
    }
    setTimeout(run, computeDelay());
  };
  setTimeout(run, computeDelay());
}

let velocityJobRunning = false;
async function runVelocitySnapshots() {
  if (velocityJobRunning) return;
  velocityJobRunning = true;
  try {
    const workspaces = await getAllActiveWorkspaces();
    for (const ws of workspaces) {
      try {
        await calculateAndCreateVelocitySnapshot(ws.id);
        log(`Velocity snapshot created for workspace "${ws.name}"`, "scheduler");
      } catch (err) {
        console.error(`Velocity snapshot failed for workspace ${ws.id}:`, err);
      }
      await delay(2000); // 2s pause between workspaces to avoid pool exhaustion
    }
  } catch (err) {
    console.error("Velocity snapshot job failed:", err);
  } finally {
    velocityJobRunning = false;
  }
}

let checkinRemindersJobRunning = false;
async function runCheckinRemindersJob() {
  if (checkinRemindersJobRunning) return;
  checkinRemindersJobRunning = true;
  try {
    await runCheckinReminders();
    log("Check-in reminders completed", "scheduler");
  } catch (err) {
    console.error("Check-in reminders job failed:", err);
  } finally {
    checkinRemindersJobRunning = false;
  }
}

let monitoringJobRunning = false;
async function runMonitoringJob() {
  if (monitoringJobRunning) return;
  monitoringJobRunning = true;
  try {
    const workspaces = await getAllActiveWorkspaces();
    for (const ws of workspaces) {
      try {
        await runProactiveMonitoring(ws.id);
      } catch (err) {
        console.error(`Monitoring failed for workspace ${ws.id}:`, err);
      }
      await delay(3000); // 3s pause between workspaces to avoid pool exhaustion
    }
    log(`Proactive monitoring completed for ${workspaces.length} workspace(s)`, "scheduler");
  } catch (err) {
    console.error("Monitoring job failed:", err);
  } finally {
    monitoringJobRunning = false;
  }
}

let expireStaleActionsJobRunning = false;
async function runExpireStaleActionsJob() {
  if (expireStaleActionsJobRunning) return;
  expireStaleActionsJobRunning = true;
  try {
    const expired = await expireStaleActions();
    if (expired > 0) {
      log(`Expired ${expired} stale agent action(s)`, "scheduler");
    }
  } catch (err) {
    console.error("Agent action expiry job failed:", err);
  } finally {
    expireStaleActionsJobRunning = false;
  }
}

let trialExpiryJobRunning = false;
async function runTrialExpiryJob() {
  if (trialExpiryJobRunning) return;
  trialExpiryJobRunning = true;
  try {
    const downgraded = await downgradeAllExpiredTrials();
    if (downgraded > 0) {
      log(`Downgraded ${downgraded} workspace(s) with expired trials`, "scheduler");
    }
  } catch (err) {
    console.error("Trial expiry job failed:", err);
  } finally {
    trialExpiryJobRunning = false;
  }
}

let tokenBudgetResetJobRunning = false;
async function runTokenBudgetResetJob() {
  if (tokenBudgetResetJobRunning) return;
  tokenBudgetResetJobRunning = true;
  try {
    // Find workspaces whose token budget needs resetting
    const { db } = await import("./db");
    const { workspaces } = await import("@shared/schema");
    const { lt, isNotNull } = await import("drizzle-orm");

    const now = new Date();
    const dueWorkspaces = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(lt(workspaces.tokenBudgetResetAt, now));

    for (const ws of dueWorkspaces) {
      try {
        await resetWorkspaceTokenBudget(ws.id);
      } catch (err) {
        console.error(`Token budget reset failed for workspace ${ws.id}:`, err);
      }
    }
    if (dueWorkspaces.length > 0) {
      log(`Reset token budgets for ${dueWorkspaces.length} workspace(s)`, "scheduler");
    }
  } catch (err) {
    console.error("Token budget reset job failed:", err);
  } finally {
    tokenBudgetResetJobRunning = false;
  }
}

let integrationSyncJobRunning = false;
async function runIntegrationSyncJob() {
  if (integrationSyncJobRunning) return;
  integrationSyncJobRunning = true;
  try {
    const allWorkspaces = await getAllActiveWorkspaces();
    for (const ws of allWorkspaces) {
      try {
        const wsIntegrations = await getWorkspaceIntegrations(ws.id);
        const hasLinear = wsIntegrations.some(
          (i) => i.integrationType === "linear" && i.status === "active" && i.substrate === "native"
        );
        if (hasLinear) {
          const result = await syncAllLinearInitiatives(ws.id);
          if (result.synced > 0 || result.failed > 0) {
            log(`Linear sync for "${ws.name}": ${result.synced} synced, ${result.failed} failed`, "scheduler");
          }
        }

        const hasJira = wsIntegrations.some(
          (i) => i.integrationType === "jira" && i.status === "active" && i.substrate === "native"
        );
        if (hasJira) {
          const result = await syncAllJiraInitiatives(ws.id);
          if (result.synced > 0 || result.failed > 0) {
            log(`Jira sync for "${ws.name}": ${result.synced} synced, ${result.failed} failed`, "scheduler");
          }
        }
      } catch (err) {
        console.error(`Integration sync failed for workspace ${ws.id}:`, err);
      }
      await delay(2000);
    }
  } catch (err) {
    console.error("Integration sync job failed:", err);
  } finally {
    integrationSyncJobRunning = false;
  }
}

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// Railway / production proxies once. Required for secure cookies (req.secure).
// req.ip is still a rotating proxy address on Railway, so the rate limiters key
// on clientKey (server/middleware/rate-limit.ts), not on req.ip.
app.set("trust proxy", 1);

// The old domain and www 301 to the canonical origin; /api/* is exempt (spec E2).
app.use(hostRedirect({ canonical: BRAND.url, legacyHosts: [`www.${BRAND_DOMAIN}`] }));

// Security headers. See server/security-headers.ts for the full rationale,
// including why COOP must be `same-origin-allow-popups` (native OAuth popups).
app.use(securityHeaders);
// Ahead of the body parser, so its 400 and 413 answers on the public roadmap read carry noindex too.
app.use("/api/shared-roadmaps", sharedRoadmapHeaders);

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({
  extended: false,
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  },
}));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      log(buildApiLogLine(req.method, path, res.statusCode, duration, capturedJsonResponse));
    }
  });

  next();
});

(async () => {
  // A GitHub App registered from inside the product (self-hosted) lives in the
  // data volume. It is read before anything asks whether there is an app.
  if (loadStoredGithubApp()) log("GitHub App: using the one registered from this server");

  await registerRoutes(httpServer, app);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // Boot-time schema provisioning + seeds (idempotent) — single source of truth
  // shared with the CI test-DB provisioner (server/scripts/provision-test-db.ts).
  // See server/boot-provision.ts.
  await runBootProvisioning(pool);

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "3000", 10);
  httpServer.listen(port, "0.0.0.0", () => {
    log(`serving on port ${port}`);

    // Scheduled jobs - start after server is listening
    startScheduledJobs();
  });
})();
