/**
 * F3 P5 (decided by Sohaib 2026-10-15): the monthly agent-action limit counts
 * what people ask for, not Pace's own nightly proposals. Real DB: the thing
 * under test is the count query's WHERE clause.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { eq } from "drizzle-orm";
import { db } from "../../db";
import { agentActions, users, workspaces } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { seedPaceSystemUser, PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { getTierConfig } from "./tier-config";
import { requireAgentActionLimit } from "./tier-guard";

let fx: TwoWorkspaceFixture;
let A: string;
const LIMIT = getTierConfig("pro").maxAgentActionsPerMonth;

function rows(initiatedByUserId: string, n: number) {
  return Array.from({ length: n }, () => ({
    workspaceId: A,
    initiatedByUserId,
    actionType: "pace_call" as const,
    actionPayload: { source: "nightly_cycle", observation: "x" },
    expiresAt: new Date(Date.now() + 86_400_000),
  }));
}

async function runGuard(actionId?: string) {
  let status = 0;
  let nextCalled = false;
  const res: any = {
    status(code: number) { status = code; return res; },
    json() { return res; },
  };
  await requireAgentActionLimit()({ workspaceId: A, params: actionId ? { id: actionId } : {} } as any, res, () => { nextCalled = true; });
  return { status, nextCalled };
}

beforeAll(async () => {
  await seedPaceSystemUser();
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  await db.update(workspaces).set({ subscriptionTier: "pro", plan: "pro" }).where(eq(workspaces.id, A));
}, 30_000);

afterEach(async () => {
  await db.delete(agentActions).where(eq(agentActions.workspaceId, A));
});

afterAll(async () => {
  await fx.cleanup();
});

describe("requireAgentActionLimit (P5)", () => {
  // protects=Pace's own proposals never count toward the monthly limit;
  // fails_when=the count includes initiated_by_user_id = 'pace-system' rows;
  // no_claim=how many nightly proposals the cycle creates
  it("a month full of pace-system rows does not lock the workspace", async () => {
    expect(LIMIT).toBeGreaterThan(0);
    await db.insert(agentActions).values(rows(PACE_SYSTEM_USER_ID, LIMIT));
    expect(await runGuard()).toEqual({ status: 0, nextCalled: true });
  });

  // protects=user-initiated proposals still count, so the limit still bites;
  // fails_when=the exclusion drops every row, not just Pace's;
  // no_claim=the limit numbers per tier (tier-config owns those)
  it("user rows still count to the limit, next to pace-system rows", async () => {
    await db.insert(agentActions).values([...rows(PACE_SYSTEM_USER_ID, 3), ...rows(fx.userId, LIMIT)]);
    expect(await runGuard()).toEqual({ status: 403, nextCalled: false });
  });

  // protects=decision 0015 R4: an agent member's proposals sit outside the monthly limit;
  // fails_when=agent rows count, or the exclusion also drops a person's rows
  it("agent member rows do not count, a person's still do", async () => {
    await db.update(users).set({ kind: "agent" }).where(eq(users.id, fx.outsiderUserId));
    try {
      await db.insert(agentActions).values(rows(fx.outsiderUserId, LIMIT));
      expect(await runGuard()).toEqual({ status: 0, nextCalled: true });
      await db.insert(agentActions).values(rows(fx.userId, LIMIT));
      expect(await runGuard()).toEqual({ status: 403, nextCalled: false });
    } finally {
      await db.update(users).set({ kind: "person" }).where(eq(users.id, fx.outsiderUserId));
    }
  });

  // protects=decision 0015 R4 at approval time; fails_when=people using up the month blocks approving an agent's proposal
  it("lets an agent's proposal be approved when people have used the month", async () => {
    await db.update(users).set({ kind: "agent" }).where(eq(users.id, fx.outsiderUserId));
    try {
      await db.insert(agentActions).values(rows(fx.userId, LIMIT));
      const [agentRow] = await db.insert(agentActions).values(rows(fx.outsiderUserId, 1)).returning({ id: agentActions.id });
      const [personRow] = await db.insert(agentActions).values(rows(fx.userId, 1)).returning({ id: agentActions.id });
      expect(await runGuard(agentRow.id)).toEqual({ status: 0, nextCalled: true });
      expect(await runGuard(personRow.id)).toEqual({ status: 403, nextCalled: false });
    } finally {
      await db.update(users).set({ kind: "person" }).where(eq(users.id, fx.outsiderUserId));
    }
  });
});
