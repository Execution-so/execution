/**
 * Weighted initiatives (row 3.7): the initiative PATCH takes a weight, and the
 * plan detail read carries each Key Result's work progress.
 *
 * Real-DB integration test (the pattern of initiatives.kr-link-scoping.test.ts):
 * the db stub alias is remapped to the real db first, and only requireAuth and
 * requireWorkspace are mocked. requireEditor is the real middleware, so the
 * viewer case proves the route's own permission check.
 */
import "dotenv/config";
import { randomUUID } from "crypto";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

vi.mock("../lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

// Fire-and-forget side effects of the PATCH; they would outlive the fixture.
vi.mock("../edition-pace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../edition-pace")>()),
  recomputeDrift: vi.fn(async () => {}),
  markDashboardStale: vi.fn(async () => {}),
  markTeamDashboardStale: vi.fn(async () => {}),
  markPlanNarrativeStaleForEntities: vi.fn(async () => {}),
  markKrNarrativeStaleForEntities: vi.fn(async () => {}),
}));

const authState = { userId: "", workspaceId: "", role: "editor" };

vi.mock("../middleware/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../middleware/auth")>()),
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: authState.userId, fullName: "Test User", email: "u@test.local" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = authState.workspaceId;
    req.workspaceRole = authState.role;
    next();
  },
}));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { initiatives, initiativeKrLinks, keyResults } from "@shared/schema";
import { eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  authState.userId = fx.userId;
  app = express();
  app.use(express.json());
  app.use("/api/initiatives", (await import("./initiatives")).default);
  app.use("/api/plans", (await import("./plans")).default);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

function actAs(workspaceId: string, role: string) {
  authState.workspaceId = workspaceId;
  authState.role = role;
}

async function weightOf(initiativeId: string): Promise<string> {
  const [row] = await db
    .select({ weight: initiatives.weight })
    .from(initiatives)
    .where(eq(initiatives.id, initiativeId));
  return row.weight;
}

async function insertInitiative(
  workspaceId: string,
  teamId: string,
  krId: string,
  values: { progressPercentage: string; weight: string; status?: "cancelled" },
): Promise<string> {
  const id = randomUUID();
  await db.insert(initiatives).values({
    id,
    workspaceId,
    teamId,
    title: "Linked work",
    ownerId: fx.userId,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    ...values,
  });
  await db.insert(initiativeKrLinks).values({ initiativeId: id, keyResultId: krId });
  return id;
}

describe("PATCH /initiatives/:id weight", () => {
  it("an existing initiative reads as weight 1", async () => {
    expect(await weightOf(fx.a.initiativeId)).toBe("1.00");
  });

  it("takes a weight from an editor", async () => {
    actAs(fx.a.workspaceId, "editor");
    const res = await request(app)
      .patch(`/api/initiatives/${fx.a.initiativeId}`)
      .send({ weight: 2.5 });
    expect(res.status).toBe(200);
    expect(res.body.data.initiative.weight).toBe("2.50");
    expect(await weightOf(fx.a.initiativeId)).toBe("2.50");
  });

  it("refuses a weight out of bounds", async () => {
    actAs(fx.a.workspaceId, "editor");
    for (const weight of [10, -0.5]) {
      const res = await request(app)
        .patch(`/api/initiatives/${fx.a.initiativeId}`)
        .send({ weight });
      expect(res.status).toBe(400);
    }
    expect(await weightOf(fx.a.initiativeId)).toBe("2.50");
  });

  it("refuses a viewer", async () => {
    actAs(fx.a.workspaceId, "viewer");
    const res = await request(app)
      .patch(`/api/initiatives/${fx.a.initiativeId}`)
      .send({ weight: 0 });
    expect(res.status).toBe(403);
    expect(await weightOf(fx.a.initiativeId)).toBe("2.50");
  });

  it("answers 404 for another workspace's initiative", async () => {
    actAs(fx.b.workspaceId, "editor");
    const res = await request(app)
      .patch(`/api/initiatives/${fx.a.initiativeId}`)
      .send({ weight: 0 });
    expect(res.status).toBe(404);
    expect(await weightOf(fx.a.initiativeId)).toBe("2.50");
  });
});

describe("GET /plans/:planId work progress", () => {
  it("adds each Key Result's work progress to its row", async () => {
    // Workspace B's own plan: its fixture initiative (0%, weight 1), one at
    // 80% weight 3, and a cancelled one at 100% weight 5 that is left out:
    // (0 * 1 + 80 * 3) / 4 = 60.
    await insertInitiative(fx.b.workspaceId, fx.b.teamId, fx.b.krId, { progressPercentage: "80", weight: "3" });
    await insertInitiative(fx.b.workspaceId, fx.b.teamId, fx.b.krId, {
      progressPercentage: "100",
      weight: "5",
      status: "cancelled",
    });
    // A link from another workspace's initiative is not this workspace's work.
    await insertInitiative(fx.a.workspaceId, fx.a.teamId, fx.b.krId, { progressPercentage: "100", weight: "9" });
    const bareKrId = randomUUID();
    await db.insert(keyResults).values({
      id: bareKrId,
      objectiveId: fx.b.objectiveId,
      title: "No initiatives",
      ownerId: fx.userId,
    });

    actAs(fx.b.workspaceId, "viewer");
    const res = await request(app).get(`/api/plans/${fx.b.planId}`);
    expect(res.status).toBe(200);
    const krs = res.body.data.objectives.flatMap((o: any) => o.keyResults);
    const byId = new Map(krs.map((kr: any) => [kr.id, kr]));
    expect((byId.get(fx.b.krId) as any).workProgress).toBe(60);
    expect((byId.get(bareKrId) as any).workProgress).toBeNull();
  });
});
