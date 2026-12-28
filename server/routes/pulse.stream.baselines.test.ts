// Real-DB suite: the draft stream saves every baseline through the lock. A read
// from the conversation's signal run anchors one (data_source, one automated
// check-in), a number the user wrote is kept, and a number nobody stated is
// saved as NULL. Only the model, the provider seam and auth are stubbed.
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

const h = vi.hoisted(() => {
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
  const wau = {
    tool: "posthog",
    metricKey: "wau",
    label: "Weekly active users",
    value: 31,
    unit: "count" as const,
    origin: "deterministic" as const,
    readAt: "2026-11-13T09:12:00.000Z",
  };
  return { wau };
});

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));
vi.mock("../lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class MockAnthropic {} }));
vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
  onboardingLimiter: (_req: any, _res: any, next: any) => next(),
  preWorkspaceOnboardingLimiter: (_req: any, _res: any, next: any) => next(),
  aiRateLimiter: (_req: any, _res: any, next: any) => next(),
  globalRateLimiter: (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../lib/ai/provider", () => ({
  getModelClient: vi.fn(async () => ({ client: {}, modelId: "test-engine-model", provider: "anthropic" })),
  isAiConfigured: vi.fn(async () => true),
}));
vi.mock("../lib/billing/token-tracker", () => ({
  consumeTokens: vi.fn(),
  checkTokenBudget: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("../lib/auth/consumed-jti-store", () => ({ consumeJtiOnce: async () => true }));
vi.mock("../lib/onboarding/signal-grounding", () => ({
  buildSignalGroundingBlock: vi.fn(async () => ""),
  getSignalRunReads: vi.fn(async () => [h.wau]),
}));
// The model's draft: one Key Result names the read (with a made up 300 beside it), one
// carries the user's "12k", one carries a 300 that only Pace ever said.
vi.mock("../lib/pace/strategy-generation-streaming-runner", () => ({
  runStrategyGenerationStreaming: vi.fn(async () => ({
    data: {
      objectives: [
        {
          title: "Grow the base",
          description: "",
          keyResults: [
            { title: "Triple weekly active users", target: "93", unit: "users", readKey: "wau", baseline: "300" },
            { title: "Grow signups", target: "36000", unit: "count", baseline: "12000" },
            { title: "Paid teams", target: "900", unit: "count", baseline: "300" },
          ],
        },
      ],
      initiatives: [],
      focusArea: "Growth",
      insight: "",
    },
    isFallback: false,
  })),
}));

import { db } from "../../server/db";
import { keyResults, krCheckins, pulseConversations, pulseMessages, teams, workspaceMembers } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { getDraftOnboardingPlanForWorkspace } from "../storage";
import { mintStreamToken } from "../lib/auth/stream-token";
import pulseRouter from "./pulse";

let fx: TwoWorkspaceFixture;
let conversationId: string;

function completeDraft(body: string) {
  const block = body.split("\n\n").find((b) => b.startsWith("event: complete"));
  const data = block?.split("\n").find((l) => l.startsWith("data: "))?.slice(6);
  return data ? JSON.parse(data).draft : undefined;
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));
  // Only the owner may save the creator's draft (persistOnboardingStrategy).
  await db
    .update(workspaceMembers)
    .set({ role: "owner" })
    .where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, fx.userId)));
  const [conv] = await db.insert(pulseConversations).values({ workspaceId: fx.a.workspaceId, userId: fx.userId }).returning();
  conversationId = conv.id;
  for (const row of [
    { role: "user" as const, content: "We want to triple weekly active users and grow from 12k signups a month" },
    { role: "assistant" as const, content: "Got it. Is it fair to say you have about 300 paid teams today?" },
    { role: "user" as const, content: "Draft it" },
  ]) {
    await db.insert(pulseMessages).values({ conversationId, ...row });
  }
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("GET /api/pulse/generate-okrs/stream saves baselines through the lock (real DB)", () => {
  it("a read anchors one, the user's number is kept, a number nobody stated is NULL", async () => {
    const app = express();
    app.use("/api/pulse", pulseRouter);
    const { token } = mintStreamToken({ userId: fx.userId, workspaceId: fx.a.workspaceId, conversationId });
    const res = await request(app)
      .get(`/api/pulse/generate-okrs/stream?token=${token}`)
      .buffer(true)
      .parse((r: any, cb: any) => {
        let body = "";
        r.on("data", (c: any) => (body += c));
        r.on("end", () => cb(null, body));
      });

    const sent = completeDraft(res.body as unknown as string);
    expect(sent?.objectives[0].keyResults.map((kr: any) => [kr.title, kr.baseline, kr.baselineFrom])).toEqual([
      ["Triple weekly active users", "31", "posthog"],
      ["Grow signups", "12000", null],
      ["Paid teams", null, null],
    ]);

    const rows = await db.select().from(keyResults).where(inArray(keyResults.objectiveId, [sent.objectives[0].id]));
    const byTitle = Object.fromEntries(rows.map((r) => [r.title, r]));
    expect(byTitle["Triple weekly active users"]).toMatchObject({
      baseline: "31.00", currentValue: "31.00", dataSource: "posthog", status: "not_started",
    });
    expect(byTitle["Grow signups"]).toMatchObject({ baseline: "12000.00", currentValue: "12000.00", dataSource: "manual" });
    expect(byTitle["Paid teams"]).toMatchObject({ baseline: null, currentValue: null, target: "900.00" });

    // One automated check-in records where the read baseline came from; the others get none.
    const checkins = await db.select().from(krCheckins).where(inArray(krCheckins.keyResultId, rows.map((r) => r.id)));
    expect(checkins).toHaveLength(1);
    expect(checkins[0]).toMatchObject({
      keyResultId: byTitle["Triple weekly active users"].id,
      previousValue: null,
      newValue: "31.00",
      isAutomated: true,
      status: "not_started",
      comment: "Baseline read from PostHog (Weekly active users) on 2026-11-13 at 09:12 UTC.",
    });

    // The review screen's reload says the same: null stays null, never "0".
    const reloaded = await getDraftOnboardingPlanForWorkspace(fx.a.workspaceId);
    expect(reloaded?.objectives[0].keyResults.map((kr) => [kr.baseline, kr.baselineFrom])).toEqual([
      ["31.00", "posthog"],
      ["12000.00", null],
      [null, null],
    ]);
  }, 30_000);
});
