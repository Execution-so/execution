import { isCloud } from "../../../test-support/edition";
// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomUUID } from "crypto";
// "../../../db" bypasses the vitest db-stub alias (which only matches the
// literal "../db" / "./db" strings) and resolves to the real server/db.ts.
import { db } from "../../../db";
import {
  workspaces,
  users,
  integrations,
  workspaceIntegrationKnowledge,
} from "@shared/schema";
import { eq } from "drizzle-orm";

// Mock all four probes so the orchestrator never makes a real HTTP call
// during tests. probeLinear gets queued responses per-test; the other three
// default to a benign retryable failure so any leaked-from-other-suites
// non-linear integration row resolves quickly without hitting the network.
vi.mock("./probes/linear-probe", () => ({
  probeLinear: vi.fn(),
}));
vi.mock("./probes/jira-probe", () => ({
  probeJira: vi.fn().mockResolvedValue({
    ok: false,
    authExpired: false,
    retryable: true,
    reason: "test-stub",
  }),
}));
vi.mock("./probes/clickup-probe", () => ({
  probeClickUp: vi.fn().mockResolvedValue({
    ok: false,
    authExpired: false,
    retryable: true,
    reason: "test-stub",
  }),
}));
vi.mock("./probes/slack-probe", () => ({
  probeSlack: vi.fn().mockResolvedValue({
    ok: false,
    authExpired: false,
    retryable: true,
    reason: "test-stub",
  }),
}));

// The Composio account lookup is a network call; stub the client so the
// composio cases below control what "is this account still ACTIVE" returns.
const composioGet = vi.hoisted(() => vi.fn());
vi.mock("../composio/client", () => ({
  getComposioClient: () => ({ connectedAccounts: { get: composioGet } }),
  isComposioConfigured: () => true,
}));

// The Composio surface probe is a network call too; the composio cases below
// queue what it returns.
const composioProbe = vi.hoisted(() => vi.fn());
vi.mock("./probes/composio-probe", () => ({ probeComposio: composioProbe }));

import { runRefreshExplore } from "./orchestrator";
import { probeLinear } from "./probes/linear-probe";

describe("R7 orchestrator: 2-consecutive-runs guard", () => {
  let ws: string;
  let user: string;
  let integrationId: string;

  beforeEach(async () => {
    ws = randomUUID();
    user = randomUUID();
    integrationId = randomUUID();
    await db.insert(users).values({
      id: user,
      email: `${user}@t.com`,
      fullName: "T",
      status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: ws,
      name: "T",
      slug: `t-${ws.slice(-8)}`,
      subscriptionTier: "pro_plus", plan: "pro_plus",
    } as any);
    await db.insert(integrations).values({
      id: integrationId,
      workspaceId: ws,
      integrationType: "linear",
      credentials: { access_token: "tok" },
      configuration: { teams: [{ id: "t1", name: "Mobile" }] },
      status: "active",
    } as any);
    vi.clearAllMocks();
  });

  it("leaves expired workspaces alone even on a targeted refresh", async () => {
    await db.update(workspaces).set({ trialEndsAt: new Date(0) }).where(eq(workspaces.id, ws));
    await runRefreshExplore({ workspaceId: ws });
    expect(probeLinear).not.toHaveBeenCalled();
  });

  // NOTE on mock scope: this suite uses `mockResolvedValue` (not …Once)
  // because the orchestrator's `select…from integrations where status='active'`
  // also picks up rows seeded by prior runs of OTHER suites against the
  // same Neon test DB. We want every probe call inside a given test to
  // return the same canned shape; per-workspace assertions filter back to
  // this test's workspace via `eq(workspaceId, ws)`.

  it("FIRST run: new team detected → emits oauth_probe row, NO pace_learned", async () => {
    (probeLinear as any).mockResolvedValue({
      ok: true,
      data: {
        teams: [
          { id: "t1", name: "Mobile", key: "MOB" },
          { id: "t2", name: "Backend", key: "BE" },
        ],
        organization: null,
      },
    });

    await runRefreshExplore({ workspaceId: ws });

    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, ws));
    const sources = rows.map((r) => r.source);
    expect(sources).toContain("oauth_probe");
    expect(sources).not.toContain("pace_learned");
  });

  it("FIRST run: breaking change → no pace_learned (need 2 consecutive)", async () => {
    (probeLinear as any).mockResolvedValue({
      ok: true,
      data: { teams: [], organization: null }, // existing 'Mobile' team removed!
    });

    await runRefreshExplore({ workspaceId: ws });

    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, ws));
    expect(rows.map((r) => r.source)).not.toContain("pace_learned");
  });

  it("SECOND consecutive run with same breaking change → emits pace_learned", async () => {
    (probeLinear as any).mockResolvedValue({
      ok: true,
      data: { teams: [], organization: null },
    });

    await runRefreshExplore({ workspaceId: ws });
    await runRefreshExplore({ workspaceId: ws });

    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, ws));
    expect(rows.map((r) => r.source)).toContain("pace_learned");
  });

  it("authExpired sets integration status to 'disconnected'", async () => {
    (probeLinear as any).mockResolvedValue({
      ok: false,
      authExpired: true,
      retryable: false,
      reason: "401",
    });

    await runRefreshExplore({ workspaceId: ws });

    const updated = await db
      .select()
      .from(integrations)
      .where(eq(integrations.id, integrationId));
    expect(updated[0].status).toBe("disconnected");
  });
});

describe("R7 orchestrator: composio rows are re-checked with Composio, never the native probes", () => {
  let ws: string;
  let user: string;
  let integrationId: string;

  beforeEach(async () => {
    ws = randomUUID();
    user = randomUUID();
    integrationId = randomUUID();
    await db.insert(users).values({ id: user, email: `${user}@t.com`, fullName: "T", status: "active" } as any);
    await db.insert(workspaces).values({ id: ws, name: "T", slug: `t-${ws.slice(-8)}`, subscriptionTier: "pro_plus", plan: "pro_plus" } as any);
    // A Composio-backed linear row: no native token, only the account id.
    await db.insert(integrations).values({
      id: integrationId,
      workspaceId: ws,
      integrationType: "linear",
      substrate: "composio",
      composioConnectedAccountId: "ca_test_recheck",
      credentials: {},
      status: "active",
    } as any);
    vi.clearAllMocks();
  });

  const statusOf = async () =>
    (await db.select().from(integrations).where(eq(integrations.id, integrationId)))[0];

  it.runIf(isCloud)("an EXPIRED account flips the row to 'error' and the native probe is never called", async () => {
    composioGet.mockResolvedValue({ id: "ca_test_recheck", status: "EXPIRED" });

    await runRefreshExplore({ workspaceId: ws });

    const row = await statusOf();
    expect(row.status).toBe("error");
    expect(row.lastRefreshAt).toBeInstanceOf(Date);
    expect(composioGet).toHaveBeenCalledWith("ca_test_recheck");
    expect(probeLinear).not.toHaveBeenCalled();
  });

  it("an ACTIVE account stays active", async () => {
    composioGet.mockResolvedValue({ id: "ca_test_recheck", status: "ACTIVE" });
    composioProbe.mockResolvedValue({ ok: true, data: {} });

    await runRefreshExplore({ workspaceId: ws });

    expect((await statusOf()).status).toBe("active");
    expect(probeLinear).not.toHaveBeenCalled();
  });

  it.runIf(isCloud)("an ACTIVE account is surface-probed: new teams become oauth_probe knowledge and the configuration", async () => {
    composioGet.mockResolvedValue({ id: "ca_test_recheck", status: "ACTIVE" });
    composioProbe.mockResolvedValue({
      ok: true,
      data: { teams: [{ id: "t-1", name: "Mobile Guild", key: "MOB" }] },
    });

    await runRefreshExplore({ workspaceId: ws });

    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, ws));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      integrationType: "linear",
      source: "oauth_probe",
      scopeKind: "workspace",
      knowledgeKey: "teams_t-1",
    });
    expect(JSON.parse(rows[0].knowledgeValue)).toEqual({ id: "t-1", name: "Mobile Guild", key: "MOB" });
    expect((await statusOf()).configuration).toEqual({ teams: [{ id: "t-1", name: "Mobile Guild", key: "MOB" }] });
    expect(probeLinear).not.toHaveBeenCalled();
  });

  it("a failed surface read writes nothing and leaves the configuration alone", async () => {
    await db.update(integrations).set({ configuration: { teams: [{ id: "t-0", name: "Old" }] } }).where(eq(integrations.id, integrationId));
    composioGet.mockResolvedValue({ id: "ca_test_recheck", status: "ACTIVE" });
    composioProbe.mockResolvedValue({ ok: false, authExpired: false, retryable: true, reason: "timed out" });

    await runRefreshExplore({ workspaceId: ws });

    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, ws));
    expect(rows).toHaveLength(0);
    const row = await statusOf();
    expect(row.status).toBe("active");
    expect(row.configuration).toEqual({ teams: [{ id: "t-0", name: "Old" }] });
  });

  it("a dead account is never surface-probed", async () => {
    composioGet.mockResolvedValue({ id: "ca_test_recheck", status: "EXPIRED" });

    await runRefreshExplore({ workspaceId: ws });

    expect(composioProbe).not.toHaveBeenCalled();
  });

  it.runIf(isCloud)("runRefreshExplore({ workspaceId }) only touches that workspace", async () => {
    const otherWs = randomUUID();
    await db.insert(workspaces).values({ id: otherWs, name: "O", slug: `o-${otherWs.slice(-8)}`, subscriptionTier: "pro_plus", plan: "pro_plus" } as any);
    await db.insert(integrations).values({
      workspaceId: otherWs,
      integrationType: "notion",
      substrate: "composio",
      composioConnectedAccountId: "ca_other",
      credentials: {},
      status: "active",
    } as any);
    composioGet.mockResolvedValue({ status: "ACTIVE" });
    composioProbe.mockResolvedValue({ ok: true, data: {} });

    await runRefreshExplore({ workspaceId: otherWs });

    expect(composioGet).toHaveBeenCalledTimes(1);
    expect(composioGet).toHaveBeenCalledWith("ca_other");
    expect((await statusOf()).lastRefreshAt).toBeNull();
  });

  it("a failed lookup leaves the row alone so the next daily pass retries", async () => {
    composioGet.mockRejectedValue(new Error("network"));

    await runRefreshExplore({ workspaceId: ws });

    expect((await statusOf()).status).toBe("active");
  });
});
