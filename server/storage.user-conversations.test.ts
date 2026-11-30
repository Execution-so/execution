import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Real Postgres: the bug was in the SQL itself (see storage-scoped.test.ts for the remap).
vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { randomUUID } from "crypto";
import { db } from "../server/db";
import { pulseConversations, pulseMessages } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { getUserConversations } from "./storage";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;
const full = randomUUID();
const empty = randomUUID();

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  for (const id of [full, empty]) {
    await db.insert(pulseConversations).values({ id, workspaceId: fx.a.workspaceId, userId: fx.userId, phase: "chat" });
  }
  for (const role of ["user", "assistant", "user"] as const) {
    await db.insert(pulseMessages).values({ conversationId: full, role, content: "x" });
  }
});

afterAll(async () => {
  await fx?.cleanup();
});

describe("getUserConversations", () => {
  // The Pace chat header read "0 messages" above a full chat (2026-11-28 self-host proof).
  it("counts each conversation's own messages", async () => {
    const rows = await getUserConversations(fx.a.workspaceId, fx.userId);
    const count = (id: string) => rows.find((r) => r.id === id)?.messageCount;
    expect(count(full)).toBe(3);
    expect(count(empty)).toBe(0);
  });
});
