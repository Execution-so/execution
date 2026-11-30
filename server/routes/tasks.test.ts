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
import { auditLogs, cycles, githubPullRequests, teams, users, userTeamRoles } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { createTaskInWorkspace } from "../lib/tasks/storage";
import { cycleEnd, firstCycleStart, workspaceToday } from "../lib/tasks/cycles";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.insert(userTeamRoles).values({ userId: fx.userId, teamId: fx.a.teamId, role: "editor" });
  authState.userId = fx.userId;
  authState.workspaceId = fx.a.workspaceId;
  app = express();
  app.use(express.json());
  app.use("/api/ws", (await import("./tasks")).default);
}, 30_000);
afterAll(async () => {
  authState.role = "editor";
  await fx.cleanup();
});

const as = (role: string) => {
  authState.role = role;
};
const mk = (over: Record<string, unknown> = {}) =>
  createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "T", ...over } as any);
const audits = (action: string, entityId: string) =>
  db.select().from(auditLogs).where(and(eq(auditLogs.action, action), eq(auditLogs.entityId, entityId)));

describe("task routes", () => {
  it("viewer cannot create, editor can", async () => {
    as("viewer");
    expect((await request(app).post("/api/ws/tasks").send({ teamId: fx.a.teamId, title: "x" })).status).toBe(403);
    as("editor");
    const res = await request(app).post("/api/ws/tasks").send({ teamId: fx.a.teamId, title: "x" });
    expect(res.status).toBe(201);
    expect(res.body.data.key).toMatch(/^[A-Z]+-\d+$/);
    expect(await audits("task.created", res.body.data.id)).toHaveLength(1);
  });

  it("an editor creates only in their own teams; an admin in any team of the workspace", async () => {
    const [other] = await db.insert(teams).values({ workspaceId: fx.a.workspaceId, name: "Not mine" }).returning();
    as("editor");
    expect((await request(app).post("/api/ws/tasks").send({ teamId: other.id, title: "x" })).status).toBe(403);
    as("admin");
    expect((await request(app).post("/api/ws/tasks").send({ teamId: other.id, title: "x" })).status).toBe(201);
    as("editor");
  });

  it("rejects an over-long description, comment and empty comment (D8)", async () => {
    as("editor");
    const bad = await request(app).post("/api/ws/tasks").send({ teamId: fx.a.teamId, title: "x", description: "a".repeat(20001) });
    expect(bad.status).toBe(400);
    const t = await mk();
    const url = `/api/ws/tasks/${t.key}/comments`;
    expect((await request(app).post(url).send({ body: "a".repeat(10001) })).status).toBe(400);
    expect((await request(app).post(url).send({ body: "" })).status).toBe(400);
    expect((await request(app).post(url).send({ body: "hi" })).status).toBe(201);
  });

  it("limit=0 counts all backlog tasks of the team with no cycle filter", async () => {
    as("editor");
    await mk({ status: "backlog" });
    await mk({ status: "backlog" });
    const res = await request(app).get(`/api/ws/tasks?teamId=${fx.a.teamId}&status=backlog&limit=0`);
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.total).toBeGreaterThanOrEqual(2);
  });

  it("filters are validated: limit max, empty status", async () => {
    expect((await request(app).get("/api/ws/tasks?limit=500")).status).toBe(400);
    expect((await request(app).get("/api/ws/tasks?status=")).status).toBe(400);
    expect((await request(app).get("/api/ws/tasks?status=nope")).status).toBe(400);
    expect((await request(app).get("/api/ws/tasks?offset=-1")).status).toBe(400);
  });

  it("a key from workspace B is a 404", async () => {
    // Distinct key prefix, so only the workspace check can make this a 404.
    await db.update(teams).set({ taskKey: "ZZB" }).where(eq(teams.id, fx.b.teamId));
    const other = await createTaskInWorkspace(fx.b.workspaceId, fx.userId, { teamId: fx.b.teamId, title: "B" });
    expect((await request(app).get(`/api/ws/tasks/${other.key}`)).status).toBe(404);
    expect((await request(app).patch(`/api/ws/tasks/${other.key}`).send({ title: "z" })).status).toBe(404);
    expect((await request(app).get(`/api/ws/tasks/${other.key}/comments`)).status).toBe(404);
  });

  it("an editor changes only their own teams' tasks; an admin any team's", async () => {
    const [other] = await db.insert(teams).values({ workspaceId: fx.a.workspaceId, name: "Not mine either" }).returning();
    const t = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: other.id, title: "Theirs" });
    as("editor");
    const refused = await request(app).patch(`/api/ws/tasks/${t.key}`).send({ status: "done" });
    expect(refused.status).toBe(403);
    expect((await request(app).get(`/api/ws/tasks/${t.key}`)).body.data.status).toBe("todo");
    as("admin");
    expect((await request(app).patch(`/api/ws/tasks/${t.key}`).send({ status: "done" })).status).toBe(200);
    as("editor");
  });

  it("PATCH with teamId is a 400; status change audits from and to", async () => {
    as("editor");
    const t = await mk();
    expect((await request(app).patch(`/api/ws/tasks/${t.key}`).send({ teamId: fx.b.teamId })).status).toBe(400);
    const res = await request(app).patch(`/api/ws/tasks/${t.key}`).send({ status: "done" });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("done");
    const rows = await audits("task.status_changed", t.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toEqual({ from: "todo", to: "done" });
    await request(app).patch(`/api/ws/tasks/${t.key}`).send({ title: "renamed" });
    expect(await audits("task.status_changed", t.id)).toHaveLength(1);
  });

  it("DELETE: creator or admin only, and it audits", async () => {
    const t = await mk();
    const [other] = await db.select().from(users).where(eq(users.id, fx.outsiderUserId));
    authState.userId = other.id;
    as("editor");
    expect((await request(app).delete(`/api/ws/tasks/${t.key}`)).status).toBe(403);
    as("admin");
    expect((await request(app).delete(`/api/ws/tasks/${t.key}`)).status).toBe(200);
    authState.userId = fx.userId;
    expect(await audits("task.deleted", t.id)).toHaveLength(1);
    expect((await request(app).get(`/api/ws/tasks/${t.key}`)).status).toBe(404);
  });

  it("comments: author or admin may delete; wrong task or workspace is 404", async () => {
    as("editor");
    const t = await mk();
    const t2 = await mk();
    const c = await request(app).post(`/api/ws/tasks/${t.key}/comments`).send({ body: "hello" });
    const id = c.body.data.id;
    expect((await request(app).delete(`/api/ws/tasks/${t2.key}/comments/${id}`)).status).toBe(404);
    authState.userId = fx.outsiderUserId;
    expect((await request(app).delete(`/api/ws/tasks/${t.key}/comments/${id}`)).status).toBe(403);
    as("admin");
    expect((await request(app).delete(`/api/ws/tasks/${t.key}/comments/${id}`)).status).toBe(200);
    authState.userId = fx.userId;
    as("editor");
    expect((await request(app).delete(`/api/ws/tasks/${t.key}/comments/${randomUUID()}`)).status).toBe(404);
  });

  it("a creator or author demoted to viewer cannot delete", async () => {
    as("editor");
    const t = await mk();
    const c = await request(app).post(`/api/ws/tasks/${t.key}/comments`).send({ body: "mine" });
    as("viewer");
    expect((await request(app).delete(`/api/ws/tasks/${t.key}/comments/${c.body.data.id}`)).status).toBe(403);
    expect((await request(app).delete(`/api/ws/tasks/${t.key}`)).status).toBe(403);
    as("editor");
    expect((await request(app).get(`/api/ws/tasks/${t.key}`)).status).toBe(200);
  });

  it("lists the pull requests linked to a task", async () => {
    const t = await mk();
    await db.insert(githubPullRequests).values({
      workspaceId: fx.a.workspaceId,
      repoFullName: "o/r",
      number: 9000 + Math.floor(Math.random() * 900),
      title: "PR",
      state: "open",
      openedAt: new Date(),
      lastActivityAt: new Date(),
      taskId: t.id,
    });
    const res = await request(app).get(`/api/ws/tasks/${t.key}/pull-requests`);
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(1);
    expect(res.body.data.items[0]).toMatchObject({ repoFullName: "o/r", title: "PR", state: "open" });

    const page = await request(app).get(`/api/ws/tasks/${t.key}/pull-requests?limit=1&offset=1`);
    expect(page.body.data).toEqual({ items: [], total: 1 });
    expect((await request(app).get(`/api/ws/tasks/${t.key}/pull-requests?limit=500`)).status).toBe(400);
  });
});

describe("cycle routes", () => {
  it("GET /cycles/current returns stats matching the tasks, and null when none", async () => {
    as("editor");
    const empty = await request(app).get(`/api/ws/cycles/current?teamId=${fx.a.teamId}`);
    expect(empty.body.data).toBeNull();

    const start = firstCycleStart(workspaceToday(new Date(), "UTC"), 1);
    const [cy] = await db
      .insert(cycles)
      .values({ workspaceId: fx.a.workspaceId, teamId: fx.a.teamId, number: 1, startsOn: start, endsOn: cycleEnd(start, 2) })
      .returning();
    await mk({ cycleId: cy.id, status: "done", initiativeId: fx.a.initiativeId });
    // Cancelled never counts in total or unlinked (R-I).
    await mk({ cycleId: cy.id, status: "cancelled" });
    await mk({ cycleId: cy.id, status: "todo" });

    const res = await request(app).get(`/api/ws/cycles/current?teamId=${fx.a.teamId}`);
    expect(res.body.data.id).toBe(cy.id);
    expect(res.body.data.stats).toEqual({ total: 2, done: 1, cancelled: 1, unlinked: 1 });

    const list = await request(app).get(`/api/ws/cycles?teamId=${fx.a.teamId}`);
    expect(list.body.data.total).toBe(1);
    expect(list.body.data.items[0].stats.total).toBe(2);
    expect((await request(app).get("/api/ws/cycles?limit=201")).status).toBe(400);
    expect((await request(app).get("/api/ws/cycles/current")).status).toBe(400);
  });
});
