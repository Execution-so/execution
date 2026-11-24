/**
 * GitHub App webhook receiver.
 *
 * Signature verification uses req.rawBody, which is captured by the global
 * express.json() verify callback in server/index.ts. The parsed JSON is on
 * req.body — we use rawBody only for the HMAC, never to parse.
 *
 * Auth: HMAC signature only — no JWT, no session.
 *
 * Returns 200 fast (under 1 second) and processes events asynchronously via a
 * bounded in-memory queue. GitHub retries on non-2xx, so we err on the side of
 * accepting + processing rather than blocking.
 */

import { Router, Request, Response } from "express";
import { verifyWebhookSignature } from "../lib/integrations/github-app/client";
import {
  handlePush,
  handlePullRequest,
  handleDeploymentStatus,
  handleRelease,
  handleInstallation,
} from "../lib/integrations/github-app/event-handlers";

const router = Router();

// Bounded queue: at most this many events processing concurrently.
// Above MAX_QUEUED, new events return 200 but get dropped (logged) so we
// never blow memory under a webhook flood.
const MAX_CONCURRENT = 5;
const MAX_QUEUED = 1000;
let inFlight = 0;
let queued = 0;

interface QueuedJob {
  eventType: string;
  payload: unknown;
  receivedAt: number;
}
const jobQueue: QueuedJob[] = [];

async function processJob(job: QueuedJob): Promise<void> {
  try {
    switch (job.eventType) {
      case "push":
        await handlePush(job.payload as any);
        break;
      case "pull_request":
        await handlePullRequest(job.payload as any);
        break;
      case "deployment_status":
        await handleDeploymentStatus(job.payload as any);
        break;
      case "release":
        await handleRelease(job.payload as any);
        break;
      case "installation":
      case "installation_repositories":
        await handleInstallation(job.payload as any);
        break;
      default:
        // Ignore everything else (we didn't subscribe to it but GitHub may still send it)
        break;
    }
  } catch (err) {
    console.error(`[github-webhook] error processing ${job.eventType}:`, err);
  }
}

function pumpQueue(): void {
  while (inFlight < MAX_CONCURRENT && jobQueue.length > 0) {
    const job = jobQueue.shift()!;
    queued--;
    inFlight++;
    processJob(job).finally(() => {
      inFlight--;
      pumpQueue();
    });
  }
}

router.post("/", (req: Request, res: Response) => {
  // req.rawBody is captured by the global express.json() verify hook in server/index.ts
  const rawBody = req.rawBody as Buffer | undefined;
  const signatureHeader = req.header("x-hub-signature-256");
  const eventType = req.header("x-github-event") || "";

  if (!rawBody || !verifyWebhookSignature(rawBody, signatureHeader)) {
    console.warn("[github-webhook] invalid signature, rejecting");
    return res.status(401).json({ error: "invalid signature" });
  }

  // Body is already parsed by express.json — req.body is the JSON object.
  const payload = req.body;

  if (queued >= MAX_QUEUED) {
    console.warn(`[github-webhook] queue full (${MAX_QUEUED}), shedding ${eventType}`);
    return res.status(200).json({ accepted: false, reason: "queue full" });
  }

  jobQueue.push({ eventType, payload, receivedAt: Date.now() });
  queued++;
  pumpQueue();

  res.status(200).json({ accepted: true });
});

export default router;
