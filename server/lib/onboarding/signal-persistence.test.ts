// Real-DB seam suite: saveOnboardingSignalRun + getOnboardingSignalRun
//
// Harness idioms mirror server/lib/signals/value-feed-integration.test.ts:
//   • db / pool imported via "../../db" — bypasses the vitest alias and gives us a live
//     Postgres connection.
//   • We also mock the db-stub module so that server/storage.ts (which imports "./db",
//     aliased to the stub) picks up the real connection too.
//   • Fixture rows are workspace-scoped with randomUUID() ids; afterAll deletes in FK order.

import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";

// ── 1. Route storage.ts's "./db" (alias → stub) to the real DB ───────────────
vi.mock("../dashboard/__mocks__/db-stub", async () => {
  return await import("../../db");
});

// ── 2. Real db + pool (bypass path — not aliased) ────────────────────────────
import { db, pool } from "../../db";

// ── 3. Schema tables for direct fixture inserts ───────────────────────────────
import {
  workspaces,
  users,
  pulseConversations,
  pulseMessages,
} from "../../../shared/schema";

// ── 4. SUT (now backed by real db via mock above) ────────────────────────────
import {
  saveOnboardingSignalRun,
  getOnboardingSignalRun,
} from "../../storage";

// ── 5. Drizzle helpers for raw assertions ────────────────────────────────────
import { eq, desc } from "drizzle-orm";

// ─────────────────────────────────────────────────────────────────────────────
// Fixture IDs — all workspace-scoped; afterAll deletes by id in FK-safe order.
// ─────────────────────────────────────────────────────────────────────────────
const suffix = randomUUID().slice(-8);
const WS_ID  = `sp-ws-${suffix}`;
const USR_ID = `sp-usr-${suffix}`;

// ─────────────────────────────────────────────────────────────────────────────
// Seed helpers
// ─────────────────────────────────────────────────────────────────────────────
async function seedWorkspaceAndUser() {
  await db.insert(workspaces).values({
    id: WS_ID,
    name: `SP Test Workspace ${suffix}`,
    slug: `sp-ws-${suffix}`,
    plan: "free",
  } as any);

  await db.insert(users).values({
    id: USR_ID,
    email: `sp-${suffix}@test.invalid`,
    fullName: `SP User ${suffix}`,
    workspaceId: WS_ID,
  } as any);
}

async function seedOnboardingConversationWithAssistantMessage(): Promise<{
  conversationId: string;
  assistantMessageId: string;
}> {
  const convId = randomUUID();

  await db.insert(pulseConversations).values({
    id: convId,
    workspaceId: WS_ID,
    userId: USR_ID,
    phase: "onboarding",
  });

  // Pre-existing metadata with onboardingState — proves merge preserves it
  const [msg] = await db
    .insert(pulseMessages)
    .values({
      conversationId: convId,
      role: "assistant",
      content: "Welcome to onboarding!",
      metadata: { onboardingState: { step: "goals", completedSteps: ["intro"] } },
    })
    .returning();

  return { conversationId: convId, assistantMessageId: msg.id };
}

// ─────────────────────────────────────────────────────────────────────────────
// Lifecycle
// ─────────────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  await seedWorkspaceAndUser();
});

afterAll(async () => {
  // Delete all pulse messages for our workspace (via conversations cascade, but explicit is safer)
  const convs = await db
    .select({ id: pulseConversations.id })
    .from(pulseConversations)
    .where(eq(pulseConversations.workspaceId, WS_ID));
  for (const conv of convs) {
    await db.delete(pulseMessages).where(eq(pulseMessages.conversationId, conv.id));
  }
  await db.delete(pulseConversations).where(eq(pulseConversations.workspaceId, WS_ID));
  await db.delete(users).where(eq(users.id, USR_ID));
  await db.delete(workspaces).where(eq(workspaces.id, WS_ID));
  await pool.end();
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────
describe("signal-persistence (real DB)", () => {
  it("saveOnboardingSignalRun + getOnboardingSignalRun round-trips on the latest assistant message", async () => {
    const { conversationId } = await seedOnboardingConversationWithAssistantMessage();
    await saveOnboardingSignalRun(conversationId, {
      runKey: "k1",
      status: "done-with-signals",
      cards: [{ type: "drift", sourceLabel: "Linear", prose: "23 issues" }],
      computedAt: new Date().toISOString(),
    });
    const run = await getOnboardingSignalRun(conversationId);
    expect(run?.status).toBe("done-with-signals");
    expect(run?.cards).toHaveLength(1);
    expect(run?.runKey).toBe("k1");
  });

  it("merging signalRun PRESERVES the existing onboardingState metadata", async () => {
    const { conversationId } = await seedOnboardingConversationWithAssistantMessage();
    await saveOnboardingSignalRun(conversationId, {
      runKey: "k2",
      status: "running",
      cards: [],
    });
    // Re-read raw message metadata and assert BOTH keys are present
    const [msg] = await db
      .select()
      .from(pulseMessages)
      .where(eq(pulseMessages.conversationId, conversationId))
      .orderBy(desc(pulseMessages.createdAt))
      .limit(1);
    expect((msg.metadata as any).onboardingState).toBeDefined();
    expect((msg.metadata as any).signalRun.runKey).toBe("k2");
  });

  it("getOnboardingSignalRun returns the run even when a LATER assistant message (no signalRun) exists", async () => {
    const { conversationId } = await seedOnboardingConversationWithAssistantMessage();
    await saveOnboardingSignalRun(conversationId, {
      runKey: "k3",
      status: "done-empty",
      cards: [],
    });
    // Insert a NEWER assistant message with no signalRun (simulates generation adding a turn).
    // Explicit +1s createdAt guarantees strict newest-first ordering so the scan must skip
    // this row and find the earlier message's signalRun — no tie-break flake under CI load.
    await db.insert(pulseMessages).values({
      conversationId,
      role: "assistant",
      content: "later message",
      metadata: {},
      createdAt: new Date(Date.now() + 1000),
    });
    const run = await getOnboardingSignalRun(conversationId);
    expect(run?.runKey).toBe("k3"); // scan must find the earlier message's signalRun
  });
});
