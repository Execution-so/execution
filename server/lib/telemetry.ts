/**
 * The anonymous usage ping a self-hosted install sends once a day: an install
 * id, the version and row counts (shared/telemetry.ts is the whole of it).
 * Cloud never sends one. TELEMETRY_DISABLED=true in .env turns it off.
 */
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db } from "../db";
import {
  workspaces,
  users,
  plans,
  keyResults,
  initiatives,
  krCheckins,
  pulseMessages,
  githubInstallations,
  integrations,
} from "@shared/schema";
import { BRAND } from "@shared/brand";
import type { TelemetryPing } from "@shared/telemetry";
import { PACE_SYSTEM_USER_ID } from "../scripts/seed-pace-system-user";

const DEFAULT_URL = `${BRAND.url}/api/telemetry/ping`;

/** Self-hosted installs only. DO_NOT_TRACK=1 is honoured as well as our own setting. */
export function telemetryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SELF_HOSTED === "true" && env.TELEMETRY_DISABLED !== "true" && env.DO_NOT_TRACK !== "1";
}

/**
 * ponytail: the id is a hash of the first workspace's id, so there is no table
 * to keep it in. It changes if that workspace is deleted (the install then
 * counts as a new one). A stored id when anything else needs per-install state.
 */
export function installIdFor(firstWorkspaceId: string): string {
  // The prefix is fixed for good: change it and every install counts as new.
  return createHash("sha256").update(`self-hosted install ${firstWorkspaceId}`).digest("hex");
}

/** Null until the install has a workspace: there is nothing to count yet. */
export async function buildTelemetryPing(): Promise<TelemetryPing | null> {
  const connected = (type: string) =>
    sql`(select count(*)::int from ${integrations} where ${integrations.integrationType} = ${type} and ${integrations.status} = 'active')`;
  const total = (table: PgTable) => sql`(select count(*)::int from ${table})`;
  const { rows } = await db.execute(sql`
    select
      (select ${workspaces.id} from ${workspaces} order by ${workspaces.createdAt} asc limit 1) as "firstWorkspaceId",
      ${total(workspaces)} as "workspaces",
      (select count(*)::int from ${users} where ${users.id} <> ${PACE_SYSTEM_USER_ID} and ${users.kind} = 'person') as "users",
      ${total(plans)} as "plans",
      ${total(keyResults)} as "keyResults",
      ${total(initiatives)} as "initiatives",
      ${total(krCheckins)} as "checkins",
      ${total(pulseMessages)} as "paceMessages",
      ${total(githubInstallations)} as "githubInstallations",
      ${connected("linear")} as "linearConnections",
      ${connected("jira")} as "jiraConnections"
  `);
  const { firstWorkspaceId, ...counts } = rows[0] as { firstWorkspaceId: string | null } & TelemetryPing["counts"];
  if (!firstWorkspaceId) return null;
  return { installId: installIdFor(firstWorkspaceId), version: process.env.APP_VERSION || "dev", counts };
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Ten minutes after boot, then once a day. An install with no workspace yet is
 * looked at again in an hour (a local query, nothing leaves the server). A
 * ping that failed waits for tomorrow, so a server makes at most one request a
 * day.
 */
export function startTelemetry(
  log: (message: string, source?: string) => void,
  send: () => Promise<PingOutcome> = sendTelemetryPing,
): void {
  if (!telemetryEnabled()) return;
  log("Anonymous usage ping is on. TELEMETRY_DISABLED=true in .env turns it off.", "telemetry");
  const tick = async () => {
    const outcome = await send();
    if (outcome !== "none") log(`ping ${outcome}`, "telemetry");
    setTimeout(tick, outcome === "none" ? HOUR_MS : 24 * HOUR_MS).unref();
  };
  setTimeout(tick, 10 * 60 * 1000).unref();
}

export type PingOutcome = "off" | "none" | "sent" | "failed";

/**
 * Sends one ping. Never throws: a server that cannot reach us keeps working.
 * "none" means there was nothing to send yet.
 */
export async function sendTelemetryPing(
  deps: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; build?: typeof buildTelemetryPing } = {},
): Promise<PingOutcome> {
  const env = deps.env ?? process.env;
  if (!telemetryEnabled(env)) return "off";
  try {
    const ping = await (deps.build ?? buildTelemetryPing)();
    if (!ping) return "none";
    const res = await (deps.fetch ?? fetch)(env.TELEMETRY_URL || DEFAULT_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ping),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
