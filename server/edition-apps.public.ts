/**
 * The edition seam for connected apps, public side: Composio (its catalog,
 * connect flow, reads and Pace's per-app tools) and the signals fabric beyond
 * GitHub (app signals, tracked metrics, signal-to-KR links, value feed,
 * customer-signal watching). The free edition connects GitHub, Linear and Jira
 * natively and keeps GitHub's merged-PRs signal; here everything else is off.
 *
 * Light like `edition-pace`: onboarding, the integration catalog, the chat
 * route and the signals ingest import it. The private repo's
 * `server/edition-apps.ts` is typed against this file; the publish job ships
 * this file as `server/edition-apps.ts`.
 */
import type { Router } from "express";
import type { integrations } from "@shared/schema";
import type { ActionMapping } from "@shared/integration-catalog";
import type { AnyPaceTool } from "./lib/pace/tools/types";
import type { PaceSkill } from "./lib/pace/skills/registry";
import type { ProbeResult } from "./lib/integrations/refresh-explore/probes/types";

// ── Native tools ────────────────────────────────────────────────────────────

/**
 * The tools this edition connects natively. A native tool that is not here
 * (Slack, ClickUp) is not in the catalog and cannot be connected. `blurb`
 * replaces the catalog's own line, which promises issue creation, and `scopes`
 * replaces the OAuth scopes the consent screen asks for: read access only,
 * since this edition never writes to a tool. Null lifts all three.
 */
export const nativeTools: Record<string, { blurb?: string; scopes?: string[] }> | null = {
  github: {},
  linear: {
    blurb: "Pace can search Linear issues and read an initiative's progress from its linked project",
    scopes: ["read"],
  },
  jira: {
    blurb: "Pace can search Jira issues and read an initiative's progress from its linked project",
    scopes: ["read:jira-work", "read:jira-user", "offline_access"],
  },
};

// ── Composio ────────────────────────────────────────────────────────────────

export interface ComposioReadResult {
  success: boolean;
  externalIds?: string[];
  externalUrls?: string[];
  data?: Record<string, unknown>;
  error?: string;
  /** On a failure: its class. Read this, do not parse `error`. */
  errorClass?: "unavailable" | "non_transient" | "transient";
  /** On a failure: the HTTP status, when Composio or the app behind it gave one. */
  httpStatus?: number;
}

const NOT_IN_EDITION = "Composio is not part of this edition";

/** COMPOSIO_API_KEY is set. */
export function isComposioConfigured(): boolean {
  return false;
}

/** One catalog-gated read through a connected Composio app. */
export async function runComposioRead(_args: {
  workspaceId: string;
  catalogKey: string;
  composioActionName: string;
  arguments: Record<string, unknown>;
}): Promise<ComposioReadResult> {
  return { success: false, error: NOT_IN_EDITION, errorClass: "unavailable" };
}

/** A raw Composio execute (onboarding's metric resolver keeps the raw envelope). */
export async function executeComposioRaw(
  _workspaceId: string,
  _composioActionName: string,
  _args: Record<string, unknown>,
): Promise<unknown> {
  throw new Error(NOT_IN_EDITION);
}

/** Onboarding's reading sample of a connected app: up to two recipe reads, counted. */
export async function sampleComposioApp(
  _workspaceId: string,
  _catalogKey: string,
): Promise<Array<{ label: string; value: number; metric: string }>> {
  return [];
}

/** The capability surface of a connected app (what Pace can read, a suggested prompt), or null to omit it. */
export function composioCapabilityFields(_row: {
  catalogKey: string;
  displayName: string;
  actionsDerivedAt: Date | null;
  supportedActions: ActionMapping[];
}): { capabilities: string[]; suggestedPrompt: string | null; deriveState: "ready" | "learning" | "failed" } | null {
  return null;
}

/** Removes the remote connected account, then the local row. Throws when it cannot; the caller deletes the row itself. */
export async function disconnectComposioApp(_workspaceId: string, _integrationType: string): Promise<void> {
  throw new Error(NOT_IN_EDITION);
}

/** Refresh-explore for a Composio row: null when the account is not active. */
export async function probeComposioApp(_row: typeof integrations.$inferSelect): Promise<ProbeResult | null> {
  return null;
}

/** Boot: seed the Composio catalog and curated actions, then sync the status tiers. */
export async function provisionComposio(): Promise<void> {}

/** Connect, finalize, PostHog project and rederive routes, mounted inside the integrations router. */
export const composioRoutes: Router | null = null;

/** Pace's tools for the workspace's connected Composio apps. */
export async function composioChatTools(_workspaceId: string): Promise<AnyPaceTool[]> {
  return [];
}

/** Pace's per-app skills for the workspace's connected Composio apps. */
export async function composioSkills(_workspaceId: string): Promise<PaceSkill[]> {
  return [];
}

// ── Signals fabric beyond GitHub ────────────────────────────────────────────

export interface AppSignalCounts {
  ingested: number;
  failed: number;
  skipped: number;
}

/** The nightly ingest's paid passes: app recipes, tracked metrics, value-feed proposals, customer-signal contradictions. */
export async function ingestAppSignals(_workspaceId: string, _observedAt: Date): Promise<AppSignalCounts> {
  return { ingested: 0, failed: 0, skipped: 0 };
}

/** track_metric, the tracked-metric tools and watch_signal, when their flags are on. */
export function signalChatTools(): AnyPaceTool[] {
  return [];
}

/** Signal facts for Pace's system prompt. Empty means none render. */
export interface SignalPromptContext {
  trackedMetricsEnabled?: boolean;
  pendingValueFeedProposals?: number;
  failingTrackedMetrics?: string[];
  posthogProjectId?: string;
  signalLinkingEnabled?: boolean;
  /** Lines for KRs whose linked sources disagree. */
  sourceConflicts?: string[];
}
export async function signalPromptContext(_workspaceId: string): Promise<SignalPromptContext> {
  return {};
}

/** Two linked sources that disagree on a KR's value, so its auto check-ins pause. */
export interface SourceConflict {
  sources: Array<{ source: string; label: string; value: number; observedAt: Date }>;
}
export async function krSourceConflict(_workspaceId: string, _krId: string): Promise<SourceConflict | undefined> {
  return undefined;
}
