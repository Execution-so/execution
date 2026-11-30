/**
 * PATCH progress is refused when it comes from tasks. Real-DB route test; same
 * harness as initiatives.complete-progress.test.ts.
 */
import "dotenv/config";
import { randomUUID } from "crypto";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));
vi.mock("../lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));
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
import { createTaskInWorkspace } from "../lib/tasks/storage";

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

async function seed(): Promise<string> {
  const id = randomUUID();
  await db.insert(initiatives).values({
    id,
    workspaceId: fx.a.workspaceId,
    teamId: fx.a.teamId,
    title: "Work",
    ownerId: fx.userId,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "in_progress",
  });
  await db.insert(initiativeKrLinks).values({ initiativeId: id, keyResultId: fx.a.krId });
  return id;
}
const task = (initiativeId: string, status: "done" | "todo") =>
  createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "T", initiativeId, status });
const row = async (id: string) => (await db.select().from(initiatives).where(eq(initiatives.id, id)))[0];

describe("PATCH /initiatives/:id progress with tasks", () => {
  it("still accepts progress when there are no tasks", async () => {
    const res = await request(app).patch(`/api/initiatives/${await seed()}`).send({ progressPercentage: 70 });
    expect(res.status).toBe(200);
  });

  it("refuses progress when the initiative has tasks", async () => {
    const id = await seed();
    await task(id, "todo");
    const res = await request(app).patch(`/api/initiatives/${id}`).send({ progressPercentage: 70 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: "Progress comes from this initiative's tasks" });
  });

  it("completing still sets 100, and all tasks done leaves the status alone", async () => {
    const id = await seed();
    await task(id, "done");
    expect((await row(id)).status).toBe("in_progress");
    const res = await request(app).patch(`/api/initiatives/${id}`).send({ status: "completed" });
    expect(res.status).toBe(200);
    expect((await row(id)).progressPercentage).toBe("100.00");
  });
});
