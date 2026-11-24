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
import { agentActions, workspaces } from "@shared/schema";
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

async function runGuard() {
  let status = 0;
  let nextCalled = false;
  const res: any = {
    status(code: number) { status = code; return res; },
    json() { return res; },
  };
  await requireAgentActionLimit()({ workspaceId: A } as any, res, () => { nextCalled = true; });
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
});
