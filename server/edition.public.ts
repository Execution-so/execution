/**
 * The edition seam, public side. The free code calls these functions and
 * nothing else from the paid code. In this file they do nothing.
 *
 * The private repo's `server/edition.ts` fills them in with the paid routes,
 * jobs and alert hooks, and is typed against this file so the two cannot drift.
 * The publish job ships this file as `server/edition.ts`. Run
 * `edition/check.sh` to compile the free code with the paid code deleted.
 */
import type { Express } from "express";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OvernightCard } from "@shared/overnight-cards";
import type { RemoteMcpContext } from "./lib/mcp/remote-server";

export interface EditionJobContext {
  log: (message: string, source?: string) => void;
  /** Runs `fn` after `firstDelayMs`, then every `intervalMs`, never overlapping itself. */
  every: (name: string, firstDelayMs: number, intervalMs: number, fn: () => Promise<void>) => void;
  scheduleDailyAtUTC: (hour: number, fn: () => Promise<void>) => void;
}

/** A monitoring insight, as alerts and Slack receive it. */
export interface EditionInsight {
  id: string;
  insightType: string;
  title: string;
  description: string;
  severity: string;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
}

/** The newest nightly batch for Momentum's "Ready for your call". Paid: the nightly brain. */
export async function listOvernightCards(_workspaceId: string, _now: Date): Promise<OvernightCard[]> {
  return [];
}

/** Mounts paid routes. Called after the free routes are mounted. */
export function registerEditionRoutes(_app: Express): void {}

/** Adds paid tools to the remote MCP server built for one request. Paid: capacity. */
export function addEditionMcpTools(_server: McpServer, _ctx: RemoteMcpContext): void {}

/** Starts paid scheduled jobs. */
export function startEditionJobs(_ctx: EditionJobContext): void {}

/** Monitoring raised one insight for `targetUserId`. Paid: a realtime alert email. */
export function onInsightRaised(
  _workspaceId: string,
  _notificationType: string,
  _insight: { title: string; description?: string | null; severity: string },
  _targetUserId: string,
): void {}

/** A monitoring pass finished with these new high-severity insights. Paid: Slack. */
export async function onHighSeverityInsights(_workspaceId: string, _insights: EditionInsight[]): Promise<void> {}

/**
 * Monitoring's Drift Radar step: recompute findings, raise an insight for each
 * alertable one and return the new ones. Paid: Drift Radar. The free edition's
 * monitoring checks (stale check-ins, at-risk KRs, blocked and overdue work) still run.
 */
export async function runDriftRadarPass(_workspaceId: string): Promise<EditionInsight[]> {
  return [];
}
