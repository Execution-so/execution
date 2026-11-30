/**
 * Task, comment and cycle routes against the real DB. Same harness as
 * initiatives.task-progress.test.ts, with the role switchable.
 */
import "dotenv/config";
import { randomUUID } from "crypto";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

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
import { cycles, initiatives, tasks as tasksTable, teams } from "@shared/schema";
import { eq } from "drizzle-orm";
import { createTaskInWorkspace } from "../lib/tasks/storage";
import { workspaceToday } from "../lib/tasks/cycles";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  authState.userId = fx.userId;
  authState.workspaceId = fx.a.workspaceId;
  app = express();
  app.use(express.json());
  app.use("/api/ws", (await import("./teams")).default);
}, 30_000);
afterAll(async () => {
  authState.role = "editor";
  await fx.cleanup();
});

const as = (role: string) => {
  authState.role = role;
};

const url = (id: string) => `/api/ws/${id}`;
const patch = (id: string, body: object) => request(app).patch(url(id)).send(body);
const newTeam = async (taskKey: string) => {
  const [t] = await db.insert(teams).values({ workspaceId: fx.a.workspaceId, name: `T-${randomUUID().slice(0, 6)}`, taskKey }).returning();
  return t;
};

describe("team task settings", () => {
  it("rejects a bad key and a bad cycleWeeks", async () => {
    as("admin");
    expect((await patch(fx.a.teamId, { taskKey: "eng" })).status).toBe(400);
    expect((await patch(fx.a.teamId, { cycleWeeks: 3 })).status).toBe(400);
  });

  it("answers 409 for a key another team uses, 404 for another workspace", async () => {
    as("admin");
    await newTeam("DUP");
    expect((await patch(fx.a.teamId, { taskKey: "DUP" })).status).toBe(409);
    expect((await patch(fx.b.teamId, { cycleWeeks: 2 })).status).toBe(404);
  });

  it("a team editor who is not lead gets 403", async () => {
    as("editor");
    expect((await patch(fx.a.teamId, { cycleWeeks: 2 })).status).toBe(403);
  });

  it("cycleWeeks 2 creates a current cycle; 2 to 1 keeps the running cycle and shortens the next", async () => {
    as("admin");
    const t = await newTeam("CYC");
    expect((await patch(t.id, { cycleWeeks: 2, cycleStartDay: 1 })).status).toBe(200);
    const rows = () => db.select().from(cycles).where(eq(cycles.teamId, t.id)).orderBy(cycles.number);
    const before = await rows();
    const today = workspaceToday(new Date(), "UTC");
    expect(before.filter((c) => c.startsOn <= today && c.endsOn >= today)).toHaveLength(1);
    expect((await patch(t.id, { cycleWeeks: 1 })).status).toBe(200);
    const after = await rows();
    expect(after[0].startsOn).toBe(before[0].startsOn);
    expect(after[0].endsOn).toBe(before[0].endsOn);
    expect(after[1].endsOn <= before[1].endsOn).toBe(true);
    expect((Date.parse(after[1].endsOn) - Date.parse(after[1].startsOn)) / 864e5).toBe(6);
    expect((await patch(t.id, { cycleWeeks: null })).status).toBe(200);
    expect(await rows()).toHaveLength(after.length);
  });

  it("turning cycles on moves Todo and In progress tasks with no cycle into the current one", async () => {
    as("admin");
    const t = await newTeam("ADO");
    const other = await newTeam("ADX");
    const mk = (teamId: string, status: string) =>
      createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId, title: status, status } as any);
    const [todo, doing, backlog, done, cancelled, otherTodo] = await Promise.all([
      mk(t.id, "todo"), mk(t.id, "in_progress"), mk(t.id, "backlog"), mk(t.id, "done"), mk(t.id, "cancelled"), mk(other.id, "todo"),
    ]);
    expect((await patch(t.id, { cycleWeeks: 2 })).status).toBe(200);
    const today = workspaceToday(new Date(), "UTC");
    const [current] = (await db.select().from(cycles).where(eq(cycles.teamId, t.id))).filter((c) => c.startsOn <= today && c.endsOn >= today);
    const cycleOf = async (id: string) => (await db.select().from(tasksTable).where(eq(tasksTable.id, id)))[0].cycleId;
    expect(await cycleOf(todo.id)).toBe(current.id);
    expect(await cycleOf(doing.id)).toBe(current.id);
    for (const x of [backlog, done, cancelled, otherTodo]) expect(await cycleOf(x.id)).toBeNull();
  });

  it("deleting a team recomputes the initiatives its tasks linked (D12)", async () => {
    as("admin");
    const t = await newTeam("DEL");
    const mkTask = (teamId: string, status: string) =>
      createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId, title: "x", status, initiativeId: fx.a.initiativeId } as any);
    await mkTask(fx.a.teamId, "todo");
    await mkTask(t.id, "done");
    const pct = async () => (await db.select().from(initiatives).where(eq(initiatives.id, fx.a.initiativeId)))[0].progressPercentage;
    expect(Number(await pct())).toBe(50);
    expect((await request(app).delete(url(t.id))).status).toBe(200);
    expect(Number(await pct())).toBe(0);
  });
});
