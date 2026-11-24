/**
 * Real-DB regression test for the P1 backlog item: persistOnboardingStrategy
 * deleted any plan named "12-Month Strategy" / "<year> Annual Strategy" by
 * NAME on every OKR-gen re-run, with no status guard, and
 * deleteOnboardingDraftPlan hard-deletes the plan's linked initiatives before
 * cascading the plan. An adopted (active) plan with that name was wiped.
 *
 * Contract under test: a non-draft plan with the onboarding name survives a
 * re-run (plan + its initiative intact, a fresh draft is created beside it);
 * a draft plan with that name is still replaced (existing refinement flow).
 *
 * Same harness as the *.scoping tests: remap the db-stub alias to the real db
 * as the FIRST mock, seed two workspaces, mutate the fixture rows into the
 * shapes under test.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../../server/db"));
vi.mock("../strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { db } from "../../../server/db";
import { plans, teams, initiatives } from "@shared/schema";
import { eq } from "drizzle-orm";
import {
  seedTwoWorkspaces,
  type TwoWorkspaceFixture,
} from "../../__test-helpers/workspace-fixture";
import { persistOnboardingStrategy } from "./persist-strategy";
import { getDraftOnboardingPlanForWorkspace } from "../../storage";

const ONBOARDING_PLAN_NAME = "12-Month Strategy";

const payload = {
  objectives: [
    {
      title: "Reach $5M ARR",
      description: "Grow ARR",
      keyResults: [{ title: "ARR EOY", baseline: "1500000", target: "5000000", unit: "$" }],
    },
  ],
  initiatives: [
    {
      title: "Hire VP Sales",
      description: "GTM bottleneck",
      linkedObjective: "Reach $5M ARR",
      startDate: "2026-05-15",
      endDate: "2026-07-10",
    },
  ],
  focusArea: "Revenue Growth",
  insight: "Founder-led GTM caps at this stage.",
};

let fx: TwoWorkspaceFixture;

async function planRow(id: string) {
  const [row] = await db.select().from(plans).where(eq(plans.id, id));
  return row ?? null;
}
async function initiativeRow(id: string) {
  const [row] = await db.select().from(initiatives).where(eq(initiatives.id, id));
  return row ?? null;
}

function run(workspaceId: string) {
  return persistOnboardingStrategy({
    workspaceId,
    userId: fx.userId,
    workspaceRole: "owner",
    data: payload as any,
    planStart: new Date("2026-05-10"),
    planEnd: new Date("2027-05-10"),
  });
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  // persistOnboardingStrategy assigns the new plan to the workspace default team.
  for (const ws of [fx.a, fx.b]) {
    await db.update(teams).set({ isDefault: true }).where(eq(teams.id, ws.teamId));
  }
  // A: an ADOPTED plan carrying the onboarding name (the data-loss case).
  await db
    .update(plans)
    .set({ name: ONBOARDING_PLAN_NAME, status: "active" })
    .where(eq(plans.id, fx.a.planId));
  // B: a DRAFT plan carrying the onboarding name (the refinement case).
  await db
    .update(plans)
    .set({ name: ONBOARDING_PLAN_NAME, status: "draft" })
    .where(eq(plans.id, fx.b.planId));
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("persistOnboardingStrategy re-run and the onboarding plan name", () => {
  it("leaves an ACTIVE '12-Month Strategy' and its initiative untouched, creating a new draft beside it", async () => {
    const result = await run(fx.a.workspaceId);

    const survivor = await planRow(fx.a.planId);
    expect(survivor).not.toBeNull();
    expect(survivor?.status).toBe("active");
    expect(await initiativeRow(fx.a.initiativeId)).not.toBeNull();

    expect(result.plan.id).not.toBe(fx.a.planId);
    expect((await planRow(result.plan.id))?.status).toBe("draft");
  }, 30_000);

  it("still replaces a DRAFT '12-Month Strategy' (its initiative goes with it)", async () => {
    const result = await run(fx.b.workspaceId);

    expect(await planRow(fx.b.planId)).toBeNull();
    expect(await initiativeRow(fx.b.initiativeId)).toBeNull();
    expect(result.plan.id).not.toBe(fx.b.planId);
  }, 30_000);

  // protects=a refine that changes the plan's length still replaces the earlier draft, and the
  // review screen reloads the new one. fails_when=drafts are matched on one name only: the year
  // draft is left beside the quarter one, or the quarter draft is never found again.
  it("a three month draft replaces a twelve month draft, and is the draft the review screen finds", async () => {
    const year = await run(fx.b.workspaceId);
    expect(year.plan.name).toBe("12-Month Strategy");

    const quarter = await persistOnboardingStrategy({
      workspaceId: fx.b.workspaceId,
      userId: fx.userId,
      workspaceRole: "owner",
      data: payload as any,
      planStart: new Date("2026-11-30T10:00:00Z"),
      planEnd: new Date("2027-02-28T10:00:00Z"),
    });

    expect(quarter.plan.name).toBe("3-Month Strategy");
    expect(await planRow(year.plan.id)).toBeNull();
    const found = await getDraftOnboardingPlanForWorkspace(fx.b.workspaceId);
    expect(found?.planId).toBe(quarter.plan.id);
    expect(found?.timePeriodEnd).toBe("2027-02-28");
  }, 30_000);
});
