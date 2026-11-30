/**
 * Completing an initiative sets its progress to 100 unless the request sends
 * one. Real-DB route test; same harness as initiatives.weight.test.ts.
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
import { initiatives, initiativeKrLinks } from "@shared/schema";
import { eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  authState.userId = fx.userId;
  authState.workspaceId = fx.a.workspaceId;
  app = express();
  app.use(express.json());
  app.use("/api/initiatives", (await import("./initiatives")).default);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

async function seed(status: "in_progress" | "completed", progress: string): Promise<string> {
  const id = randomUUID();
  await db.insert(initiatives).values({
    id,
    workspaceId: fx.a.workspaceId,
    teamId: fx.a.teamId,
    title: "Work",
    ownerId: fx.userId,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status,
    progressPercentage: progress,
  });
  await db.insert(initiativeKrLinks).values({ initiativeId: id, keyResultId: fx.a.krId });
  return id;
}

async function patch(id: string, body: object): Promise<string> {
  const res = await request(app).patch(`/api/initiatives/${id}`).send(body);
  expect(res.status).toBe(200);
  const [row] = await db.select().from(initiatives).where(eq(initiatives.id, id));
  return row.progressPercentage;
}

describe("PATCH /initiatives/:id completed sets progress", () => {
  it("sets progress to 100 when it becomes completed with no progress sent", async () => {
    expect(await patch(await seed("in_progress", "40"), { status: "completed" })).toBe("100.00");
  });
  it("keeps a progress the request sends", async () => {
    expect(
      await patch(await seed("in_progress", "40"), { status: "completed", progressPercentage: 80 }),
    ).toBe("80.00");
  });
  it("leaves progress alone when it was already completed", async () => {
    expect(await patch(await seed("completed", "60"), { status: "completed" })).toBe("60.00");
  });
  it("leaves progress alone when it leaves completed", async () => {
    expect(await patch(await seed("completed", "100"), { status: "in_progress" })).toBe("100.00");
  });
});
