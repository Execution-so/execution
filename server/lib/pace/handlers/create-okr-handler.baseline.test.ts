// Real-DB suite: Pace chat's create_okr keeps a baseline only when the user wrote
// that number in this conversation, and says so for each one it drops.
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../../dashboard/__mocks__/db-stub", () => import("../../../db"));
vi.mock("../../strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { db } from "../../../db";
import { keyResults, pulseConversations, pulseMessages } from "@shared/schema";
import { inArray } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../../__test-helpers/workspace-fixture";
import { performCreateOkr } from "./create-okr-handler";

let fx: TwoWorkspaceFixture;
let thisConversation: string;

async function conversation(workspaceId: string, rows: Array<{ role: "user" | "assistant"; content: string }>) {
  const [conv] = await db.insert(pulseConversations).values({ workspaceId, userId: fx.userId }).returning();
  for (const row of rows) await db.insert(pulseMessages).values({ conversationId: conv.id, ...row });
  return conv.id;
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  thisConversation = await conversation(fx.a.workspaceId, [
    { role: "user", content: "We have 40 paying teams today and want 120" },
    { role: "assistant", content: "Weekly active users is probably around 300, shall I use that?" },
    { role: "user", content: "Yes, create it" },
  ]);
  // Same workspace, another conversation: its numbers are not this conversation's.
  await conversation(fx.a.workspaceId, [{ role: "user", content: "Our weekly active users are 300" }]);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("create_okr baselines (real DB)", () => {
  it("keeps a stated baseline, saves an unstated one as NULL and names it in the summary", async () => {
    const result = await performCreateOkr(
      {
        objective: { title: "Grow the base" },
        keyResults: [
          { title: "Paying teams", target: 120, baseline: 40, unit: "count" },
          { title: "Triple weekly active users", target: 900, baseline: 300, unit: "users" },
          { title: "NPS", target: 50, unit: "points" },
        ],
      },
      { workspaceId: fx.a.workspaceId, userId: fx.userId, userRole: "owner", conversationId: thisConversation, auditActor: { userId: fx.userId } } as any,
    );

    const rows = await db.select().from(keyResults).where(inArray(keyResults.id, result.keyResultIds));
    const byTitle = Object.fromEntries(rows.map((r) => [r.title, r]));
    expect(byTitle["Paying teams"]).toMatchObject({ baseline: "40.00", currentValue: "40.00" });
    // 300 is in Pace's turn here and in another conversation's user turn: neither counts.
    expect(byTitle["Triple weekly active users"]).toMatchObject({ baseline: null, currentValue: null, target: "900.00" });
    expect(byTitle["NPS"]).toMatchObject({ baseline: null, currentValue: null });

    expect(result.summary).toContain(
      '"Triple weekly active users" has no baseline yet: that number is not one the user wrote here.',
    );
    expect(result.summary).not.toContain('"Paying teams" has no baseline');
    expect(result.summary).not.toContain('"NPS" has no baseline');
  }, 30_000);
});
