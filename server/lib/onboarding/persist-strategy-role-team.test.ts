// Real-DB seam suite: persistOnboardingStrategy role/team routing.
//
// Harness idioms mirror server/lib/onboarding/find-or-create-team.test.ts:
//   • db / pool imported via "../../db" — bypasses the vitest alias ("./db" → stub)
//     and gives us a live Postgres connection.
//   • We ALSO mock the db-stub module so that server/storage.ts (which imports "./db",
//     aliased to the stub) picks up the real connection too.
//   • Fixture rows are workspace-scoped with randomUUID() ids; afterAll deletes in FK order.

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "crypto";

// ── Route storage.ts's "./db" (alias → stub) to the real DB ──────────────────
vi.mock("../dashboard/__mocks__/db-stub", async () => {
  return await import("../../db");
});

// ── Real db + pool (bypass path — not aliased) ────────────────────────────────
import { db, pool } from "../../db";

// ── Schema tables for direct fixture inserts / assertions ────────────────────
import { workspaces, teams, plans, users, userTeamRoles, initiatives } from "../../../shared/schema";
import { eq } from "drizzle-orm";

// ── Storage helpers used in beforeAll ─────────────────────────────────────────
import { createUser, createTeam, getUser } from "../../storage";

// ── System under test ─────────────────────────────────────────────────────────
import { persistOnboardingStrategy } from "./persist-strategy";

// ─────────────────────────────────────────────────────────────────────────────
// Fixture IDs — all workspace-scoped; afterAll deletes in FK-safe order.
// ─────────────────────────────────────────────────────────────────────────────
const suffix = randomUUID().slice(-8);
const WS_ID = `prt-ws-${suffix}`;
const USR_ID = `prt-usr-${suffix}`;

const baseData = {
  focusArea: "Growth",
  insight: "",
  objectives: [
    {
      title: "Win Q3",
      description: "",
      keyResults: [
        { title: "Ship X", target: "100", baseline: "0", unit: "count" },
      ],
    },
  ],
  initiatives: [
    {
      title: "Build X",
      description: "",
      linkedObjective: "Win Q3",
      startDate: "2026-07-01",
      endDate: "2026-09-01",
    },
  ],
} as any;

const start = new Date("2026-06-01T00:00:00Z");
const end = new Date("2026-12-01T00:00:00Z");

describe("persistOnboardingStrategy role/team routing (real DB)", () => {
  beforeAll(async () => {
    await db.insert(workspaces).values({
      id: WS_ID,
      name: `PRT ${suffix}`,
      slug: `prt-ws-${suffix}`,
      subscriptionTier: "pro_plus", plan: "pro_plus",
    } as any);
    await createUser({
      id: USR_ID,
      email: `prt-${suffix}@test.invalid`,
      fullName: `PRT User ${suffix}`,
    } as any);
    // Default Company team (mirrors workspace creation).
    await createTeam({ workspaceId: WS_ID, name: "Company", isDefault: true } as any);
  }, 30_000);

  afterAll(async () => {
    // FK-order cleanup, ALL scoped to this test's workspace/user only.
    // Deleting the plan CASCADEs to its objectives + key_results (CASCADE FKs),
    // so never touch those tables globally.
    await db.delete(initiatives).where(eq(initiatives.workspaceId, WS_ID));
    await db.delete(plans).where(eq(plans.workspaceId, WS_ID));
    await db.delete(userTeamRoles).where(eq(userTeamRoles.userId, USR_ID));
    await db.delete(teams).where(eq(teams.workspaceId, WS_ID));
    await db.delete(users).where(eq(users.id, USR_ID));
    await db.delete(workspaces).where(eq(workspaces.id, WS_ID));
    await pool.end();
  });

  it("company scope → plan on Company team, jobTitle set (regression)", async () => {
    const res = await persistOnboardingStrategy({
      workspaceId: WS_ID,
      userId: USR_ID,
      workspaceRole: "owner",
      data: baseData,
      planStart: start,
      planEnd: end,
      okrScope: "company",
      teamName: null,
      userRole: "CEO",
    } as any);
    const plan = (await db.select().from(plans).where(eq(plans.id, res.plan.id)))[0];
    const company = (await db.select().from(teams).where(eq(teams.workspaceId, WS_ID))).find(
      (t) => t.name === "Company",
    )!;
    expect(plan.teamId).toBe(company.id);
    expect(res.draftSummary.teamScope).toBeNull();
    const u = await getUser(USR_ID);
    expect(u?.jobTitle).toBe("CEO");
  });

  it("team scope → new team created, user is lead+primary, plan+initiatives on that team", async () => {
    // Delete the plan from the previous test so this run starts fresh
    await db.delete(initiatives).where(eq(initiatives.workspaceId, WS_ID));
    await db.delete(plans).where(eq(plans.workspaceId, WS_ID));

    const res = await persistOnboardingStrategy({
      workspaceId: WS_ID,
      userId: USR_ID,
      workspaceRole: "owner",
      data: baseData,
      planStart: start,
      planEnd: end,
      okrScope: "team",
      teamName: "Product",
      userRole: "Director of Product",
    } as any);
    const product = (await db.select().from(teams).where(eq(teams.workspaceId, WS_ID))).find(
      (t) => t.name === "Product",
    )!;
    expect(product).toBeDefined();
    const plan = (await db.select().from(plans).where(eq(plans.id, res.plan.id)))[0];
    expect(plan.teamId).toBe(product.id);
    expect(res.draftSummary.teamScope).toEqual({ teamName: "Product" });
    const role = (await db.select().from(userTeamRoles).where(eq(userTeamRoles.userId, USR_ID))).find(
      (r) => r.teamId === product.id,
    )!;
    expect(role.role).toBe("lead");
    expect(role.isPrimaryTeam).toBe(true);
    const inits = (await db.select().from(initiatives).where(eq(initiatives.workspaceId, WS_ID))).filter(
      (i) => i.teamId === product.id,
    );
    expect(inits.length).toBeGreaterThan(0);
    const u = await getUser(USR_ID);
    expect(u?.jobTitle).toBe("Director of Product");
  }, 30_000);

  it("team scope refine re-run → idempotent team + role, new plan id each time", async () => {
    // The previous test already created "Product" team and added user as lead+primary.
    // Run persistOnboardingStrategy a second time for the same team — this is test #3,
    // acting as "run #2" for the "Product" team scenario.
    // Delete the current plan first (mirrors the re-run guard inside persistOnboardingStrategy
    // itself; but that internal guard already does this — we just confirm it works end-to-end).
    const plansBefore = await db.select().from(plans).where(eq(plans.workspaceId, WS_ID));
    const planIdBefore = plansBefore[0]?.id;

    const res2 = await persistOnboardingStrategy({
      workspaceId: WS_ID,
      userId: USR_ID,
      workspaceRole: "owner",
      data: baseData,
      planStart: start,
      planEnd: end,
      okrScope: "team",
      teamName: "Product",
      userRole: "Director of Product",
    } as any);

    // 1. Still exactly ONE "Product" team in the workspace.
    const allTeams = await db.select().from(teams).where(eq(teams.workspaceId, WS_ID));
    const productTeams = allTeams.filter((t) => t.name === "Product");
    expect(productTeams.length).toBe(1);

    // 2. Still exactly ONE userTeamRoles row for (user, product team), still role "lead".
    const productTeam = productTeams[0];
    const allRoles = await db.select().from(userTeamRoles).where(eq(userTeamRoles.userId, USR_ID));
    const productRoles = allRoles.filter((r) => r.teamId === productTeam.id);
    expect(productRoles.length).toBe(1);
    expect(productRoles[0].role).toBe("lead");

    // 3. The second run's plan id differs from the first run's plan id (refine deleted + recreated).
    expect(res2.plan.id).not.toBe(planIdBefore);

    // 4. teamScope is still { teamName: "Product" }.
    expect(res2.draftSummary.teamScope).toEqual({ teamName: "Product" });
  }, 30_000);
});
