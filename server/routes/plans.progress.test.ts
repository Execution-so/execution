/**
 * The plans list and the strategy hierarchy report a plan's progress computed
 * from its key results. They used to return the stored plans.progress_percentage,
 * which nothing updates, so every real plan showed 0%.
 *
 * Real-DB test (same pattern as plans.kr-scoping.test.ts): the stub module id
 * is remapped to the real db as the FIRST mock.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));
vi.mock("../lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

const authState = { userId: "u-1", workspaceId: "" };
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: authState.userId };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = authState.workspaceId;
    req.workspaceRole = "owner";
    next();
  },
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { keyResults, plans, users } from "@shared/schema";
import { eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  // Workspace A's only key result is 40% of the way, workspace B's is 10%.
  // (The fixture's key results have no numbers at all, which the product's
  // own math reads as 100%: baseline equals target and current is not below it.)
  await db
    .update(keyResults)
    .set({ baseline: "0", target: "200", currentValue: "80" })
    .where(eq(keyResults.id, fx.a.krId));
  await db
    .update(keyResults)
    .set({ baseline: "0", target: "200", currentValue: "20" })
    .where(eq(keyResults.id, fx.b.krId));
  const plansRouter = (await import("./plans")).default;
  app = express();
  app.use(express.json());
  app.use("/api/plans", plansRouter);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("plan progress is computed on read", () => {
  it("the stored column still says 0, which is why it is never the answer", async () => {
    const [row] = await db.select().from(plans).where(eq(plans.id, fx.a.planId));
    expect(Number(row.progressPercentage)).toBe(0);
  });

  it("GET / reports the progress of the plan's key results", async () => {
    authState.workspaceId = fx.a.workspaceId;
    const res = await request(app).get("/api/plans");
    expect(res.status).toBe(200);
    expect(res.body.data.plans).toHaveLength(1);
    expect(res.body.data.plans[0]).toMatchObject({ id: fx.a.planId, progressPercentage: "40" });
  });

  it("GET / in the other workspace reports its own plan's number, not workspace A's", async () => {
    authState.workspaceId = fx.b.workspaceId;
    const res = await request(app).get("/api/plans");
    expect(res.body.data.plans).toHaveLength(1);
    expect(res.body.data.plans[0]).toMatchObject({ id: fx.b.planId, progressPercentage: "10" });
  });

  it("GET /strategy-hierarchy reports the same number on the plan", async () => {
    authState.workspaceId = fx.a.workspaceId;
    const res = await request(app).get("/api/plans/strategy-hierarchy");
    expect(res.status).toBe(200);
    const all = [...res.body.data.companyPlans, ...res.body.data.teamPlans];
    expect(all).toHaveLength(1);
    expect(all[0].progressPercentage).toBe("40");
    expect(all[0].objectives[0].progressPercentage).toBe("40");
  });
});

describe("GET /:planId", () => {
  it("names each Key Result's owner, which the board view's cards show", async () => {
    authState.workspaceId = fx.a.workspaceId;
    const [owner] = await db.select().from(users).where(eq(users.id, fx.userId));
    const res = await request(app).get(`/api/plans/${fx.a.planId}`);
    expect(res.status).toBe(200);
    expect(owner.fullName).toBeTruthy();
    expect(res.body.data.objectives[0].keyResults[0]).toMatchObject({ id: fx.a.krId, ownerName: owner.fullName });
  });
});
