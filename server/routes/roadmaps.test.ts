/**
 * Saved roadmaps routes against the real DB. REAL requireWorkspace (role comes
 * from workspace_members); only requireAuth is mocked. Every cross-workspace
 * refusal asserts the victim row.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const authState = { userId: "" };
vi.mock("../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: authState.userId };
      next();
    },
  };
});

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { auditLogs, roadmaps, users, workspaceMembers, teams, initiatives, initiativeKrLinks, tasks, krCheckins, githubPullRequests, initiativeDependencies } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;
let app: express.Express;
const editorId = randomUUID();
const editor2Id = randomUUID();
const viewerId = randomUUID();
const as = (userId: string) => {
  authState.userId = userId;
};
const base = (w: string) => `/api/workspaces/${w}/roadmaps`;
const A = () => base(fx.a.workspaceId);
const rowOf = async (id: string) => (await db.select().from(roadmaps).where(eq(roadmaps.id, id)))[0];
const audits = async (entityId: string, action: string, userId?: string) =>
  (await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, entityId), eq(auditLogs.action, action)))).filter((r) => !userId || r.userId === userId);
const builtIn = async (workspaceId: string) =>
  (await request(app).get(base(workspaceId))).body.data.roadmaps[0] as { id: string; name: string; isBuiltIn: boolean };

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.insert(users).values([editorId, editor2Id, viewerId].map((id) => ({ id, email: `rm-${id}@test.local`, fullName: "Rita Map", passwordHash: "x" })));
  await db.insert(workspaceMembers).values([
    { workspaceId: fx.a.workspaceId, userId: editorId, role: "editor" },
    { workspaceId: fx.a.workspaceId, userId: editor2Id, role: "editor" },
    { workspaceId: fx.a.workspaceId, userId: viewerId, role: "viewer" },
    // Editor in B too, so a cross-workspace request passes requireWorkspace and reaches the 404.
    { workspaceId: fx.b.workspaceId, userId: editorId, role: "editor" },
  ]);
  const roadmapsRouter = (await import("./roadmaps")).default;
  const initiativesRouter = (await import("./initiatives")).default;
  app = express();
  app.use(express.json());
  app.use("/api/workspaces/:workspaceId/roadmaps", roadmapsRouter);
  app.use("/api/workspaces/:workspaceId/initiatives", initiativesRouter);
});

afterAll(async () => {
  await fx?.cleanup();
  await db.delete(users).where(inArray(users.id, [editorId, editor2Id, viewerId]));
});

describe("built-in roadmap and listing", () => {
  // protects=a fresh workspace has its built-in roadmap first; fails_when=the list is empty or the built-in is not first
  it("GET / on a fresh workspace returns the built-in roadmap", async () => {
    as(viewerId);
    const res = await request(app).get(A());
    expect(res.status).toBe(200);
    expect(res.body.data.roadmaps[0]).toMatchObject({ name: "All initiatives", isBuiltIn: true, removed: { teamIds: [], ownerIds: [], planIds: [] } });
    expect(res.body.data.initiativeCount).toBeGreaterThanOrEqual(1);
  });

  // protects=two first visits do not create two built-in rows; fails_when=ensureBuiltInRoadmap races past the unique index
  it("two parallel GET / on a fresh workspace leave exactly one built-in row", async () => {
    as(editorId);
    await Promise.all([request(app).get(base(fx.b.workspaceId)), request(app).get(base(fx.b.workspaceId))]);
    const rows = await db.select().from(roadmaps).where(and(eq(roadmaps.workspaceId, fx.b.workspaceId), eq(roadmaps.isBuiltIn, true)));
    expect(rows).toHaveLength(1);
  });

  // protects=list order built-in then newest edit first, and pagination; fails_when=order or total is wrong
  it("lists built-in, then B, then A", async () => {
    as(editorId);
    const a = await request(app).post(A()).send({ name: "Order A", viewType: "timeline" });
    const b = await request(app).post(A()).send({ name: "Order B", viewType: "timeline" });
    const res = await request(app).get(`${A()}?limit=100`);
    const names: string[] = res.body.data.roadmaps.map((r: any) => r.name);
    expect(names.slice(0, 3)).toEqual(["All initiatives", "Order B", "Order A"]);
    const page = await request(app).get(`${A()}?limit=1&offset=1`);
    expect(page.body.data.roadmaps).toHaveLength(1);
    expect(page.body.data.total).toBe(res.body.data.total);
    expect((await request(app).get(`${A()}?limit=500`)).status).toBe(400);
    await db.delete(roadmaps).where(inArray(roadmaps.id, [a.body.data.id, b.body.data.id]));
  });
});

describe("POST /", () => {
  // protects=editors create with config defaults; fails_when=defaults are missing or the audit row is not written
  it("creates as editor with parsed defaults and audits it", async () => {
    as(editorId);
    const res = await request(app).post(A()).send({ name: "  Mine  ", viewType: "timeline" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: "Mine", isBuiltIn: false, createdBy: { id: editorId }, config: { groupBy: "key_result", zoom: "month", colorBy: "status", showInactiveLanes: false } });
    expect(await audits(res.body.data.id, "roadmap.created")).toHaveLength(1);
  });

  // protects=board views are creatable; fails_when=kanban or now_next_later is refused or an unknown view is accepted
  it("creates kanban and now_next_later roadmaps and refuses an unknown view", async () => {
    as(editorId);
    for (const viewType of ["kanban", "now_next_later"]) {
      const r = await request(app).post(A()).send({ name: "Board", viewType });
      expect(r.status).toBe(201);
      expect(r.body.data.viewType).toBe(viewType);
    }
    expect((await request(app).post(A()).send({ name: "Board", viewType: "gantt" })).status).toBe(400);
  });

  // protects=viewers cannot write; fails_when=a viewer POST creates a row
  it("is 403 for a viewer", async () => {
    as(viewerId);
    expect((await request(app).post(A()).send({ name: "Nope", viewType: "timeline" })).status).toBe(403);
  });

  // protects=bad bodies are refused; fails_when=a blank name, bad config or extra key is accepted
  it("is 400 for a blank name, a bad config or an extra key", async () => {
    as(editorId);
    expect((await request(app).post(A()).send({ name: "   ", viewType: "timeline" })).status).toBe(400);
    expect((await request(app).post(A()).send({ name: "x", viewType: "timeline", config: { groupBy: "x" } })).status).toBe(400);
    expect((await request(app).post(A()).send({ name: "x", viewType: "timeline", extra: 1 })).status).toBe(400);
  });
});

describe("GET /:id", () => {
  // protects=filters that point at deleted things are reported; fails_when=removed misses a gone team, flags a hidden plan or a user who left
  it("reports removed filter ids", async () => {
    as(editorId);
    const goneTeam = randomUUID();
    const realTeam = fx.a.teamId;
    const [row] = await db
      .insert(roadmaps)
      .values({
        workspaceId: fx.a.workspaceId,
        name: "Removed",
        config: { filters: { teamIds: [goneTeam, realTeam], ownerIds: [viewerId, randomUUID()], planIds: [fx.a.planId, fx.b.planId] } },
      })
      .returning();
    // viewerId stays a user but leaves the workspace: not removed. A plan a viewer cannot otherwise see stays listed.
    await db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, viewerId)));
    const res = await request(app).get(`${A()}/${row.id}`);
    await db.insert(workspaceMembers).values({ workspaceId: fx.a.workspaceId, userId: viewerId, role: "viewer" });
    expect(res.status).toBe(200);
    expect(res.body.data.removed.teamIds).toEqual([goneTeam]);
    expect(res.body.data.removed.ownerIds).toHaveLength(1);
    expect(res.body.data.removed.ownerIds).not.toContain(viewerId);
    expect(res.body.data.removed.planIds).toEqual([fx.b.planId]);
    const list = await request(app).get(`${A()}?limit=100`);
    expect(list.body.data.roadmaps.find((r: any) => r.id === row.id).removed).toEqual({ teamIds: [], ownerIds: [], planIds: [] });
    await db.delete(roadmaps).where(eq(roadmaps.id, row.id));
  });

  // protects=a bad stored config never breaks the read; fails_when=the API throws or returns the raw value
  it("falls back per key for a corrupt stored config", async () => {
    as(viewerId);
    const [row] = await db.insert(roadmaps).values({ workspaceId: fx.a.workspaceId, name: "Corrupt", config: { groupBy: "nonsense", zoom: "year" } }).returning();
    const res = await request(app).get(`${A()}/${row.id}`);
    expect(res.body.data.config).toMatchObject({ groupBy: "key_result", zoom: "year" });
    await db.delete(roadmaps).where(eq(roadmaps.id, row.id));
  });

  // protects=default resolves to the built-in row; fails_when=default is 404 on a workspace that never listed
  it("resolves 'default' to the built-in roadmap", async () => {
    as(viewerId);
    const res = await request(app).get(`${A()}/default`);
    expect(res.body.data).toMatchObject({ name: "All initiatives", isBuiltIn: true });
  });
});

describe("cross-workspace", () => {
  // protects=B's roadmap is invisible and untouched from A on every by-id route; fails_when=any route answers 403, 200, or changes the row
  it("answers 404 and leaves the victim row alone", async () => {
    as(editorId);
    const [victim] = await db.insert(roadmaps).values({ workspaceId: fx.b.workspaceId, name: "Victim", config: {} }).returning();
    const url = `${A()}/${victim.id}`;
    expect((await request(app).get(url)).status).toBe(404);
    expect((await request(app).patch(url).send({ name: "Hacked" })).status).toBe(404);
    expect((await request(app).post(`${url}/duplicate`)).status).toBe(404);
    expect((await request(app).delete(url)).status).toBe(404);
    const after = await rowOf(victim.id);
    expect(after.name).toBe("Victim");
    expect(after.updatedAt.getTime()).toBe(victim.updatedAt.getTime());
    expect(await db.select().from(roadmaps).where(and(eq(roadmaps.workspaceId, fx.a.workspaceId), eq(roadmaps.name, "Copy of Victim")))).toHaveLength(0);
    await db.delete(roadmaps).where(eq(roadmaps.id, victim.id));
  });
});

describe("PATCH /:id", () => {
  // protects=config edits persist, move updatedAt, work on the built-in row; fails_when=groupBy does not change or updatedAt stays
  it("changes groupBy on the built-in row and moves updatedAt", async () => {
    as(editorId);
    const bi = await builtIn(fx.a.workspaceId);
    const before = (await rowOf(bi.id)).updatedAt.getTime();
    const res = await request(app).patch(`${A()}/${bi.id}`).send({ revision: bi.revision, config: { groupBy: "team" } });
    expect(res.status).toBe(200);
    expect(res.body.data.config.groupBy).toBe("team");
    expect((await rowOf(bi.id)).updatedAt.getTime()).toBeGreaterThan(before);
  });

  // protects=viewers and empty or unknown bodies are refused; fails_when=any is accepted
  it("is 403 for a viewer and 400 for an empty or unknown body", async () => {
    const bi = await builtIn(fx.a.workspaceId);
    as(viewerId);
    expect((await request(app).patch(`${A()}/${bi.id}`).send({ name: "x" })).status).toBe(403);
    as(editorId);
    expect((await request(app).patch(`${A()}/${bi.id}`).send({})).status).toBe(400);
    expect((await request(app).patch(`${A()}/${bi.id}`).send({ foo: 1 })).status).toBe(400);
  });

  // protects=each explicit shared save and rename has its own history entry; fails_when=edits are coalesced
  it("audits each explicit settings save and rename", async () => {
    as(editorId);
    const { body } = await request(app).post(A()).send({ name: "Audited", viewType: "timeline" });
    const id = body.data.id;
    for (const [revision, z] of ["week", "quarter", "year"].entries()) await request(app).patch(`${A()}/${id}`).send({ revision, config: { zoom: z } });
    expect(await audits(id, "roadmap.updated")).toHaveLength(3);
    await request(app).patch(`${A()}/${id}`).send({ name: "Audited 2" });
    expect(await audits(id, "roadmap.updated")).toHaveLength(4);
    as(editor2Id);
    await request(app).patch(`${A()}/${id}`).send({ revision: 3, config: { zoom: "month" } });
    expect(await audits(id, "roadmap.updated", editor2Id)).toHaveLength(1);
    await db.delete(roadmaps).where(eq(roadmaps.id, id));
  });
});

describe("duplicate and delete", () => {
  // protects=duplicate copies config as a normal row; fails_when=the copy is built-in, misnamed or loses config
  it("duplicates the built-in roadmap as a non-built-in copy", async () => {
    as(editorId);
    const bi = await builtIn(fx.a.workspaceId);
    const res = await request(app).post(`${A()}/${bi.id}/duplicate`);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: "Copy of All initiatives", isBuiltIn: false });
    const src = await request(app).get(`${A()}/${bi.id}`);
    expect(res.body.data.config).toEqual(src.body.data.config);
    await db.delete(roadmaps).where(eq(roadmaps.id, res.body.data.id));
  });

  // protects=built-in survives delete, others delete with an audit row; fails_when=built-in is removed or the audit is missing
  it("refuses to delete the built-in and deletes a normal row", async () => {
    as(editorId);
    const bi = await builtIn(fx.a.workspaceId);
    const refused = await request(app).delete(`${A()}/${bi.id}`);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe("The built-in roadmap cannot be deleted.");
    expect(await rowOf(bi.id)).toBeDefined();
    const { body } = await request(app).post(A()).send({ name: "Doomed", viewType: "timeline" });
    expect((await request(app).delete(`${A()}/${body.data.id}`)).status).toBe(200);
    expect(await rowOf(body.data.id)).toBeUndefined();
    expect(await audits(body.data.id, "roadmap.deleted")).toHaveLength(1);
  });

  // protects=viewers cannot duplicate or delete; fails_when=a viewer copy appears or the row is gone
  it("is 403 for a viewer on duplicate and delete", async () => {
    as(editorId);
    const { body } = await request(app).post(A()).send({ name: "Viewer target", viewType: "timeline" });
    const id = body.data.id;
    const before = (await request(app).get(A())).body.data.roadmaps.length;
    as(viewerId);
    expect((await request(app).post(`${A()}/${id}/duplicate`)).status).toBe(403);
    expect((await request(app).delete(`${A()}/${id}`)).status).toBe(403);
    expect(await rowOf(id)).toBeDefined();
    expect((await request(app).get(A())).body.data.roadmaps.length).toBe(before);
    await db.delete(roadmaps).where(eq(roadmaps.id, id));
  });
});

describe("roadmap-data lanes", () => {
  // protects=the roadmap page can filter lanes by plan; fails_when=a lane has no planId
  it("carries planId on each swim lane", async () => {
    as(viewerId);
    const res = await request(app).get(`/api/workspaces/${fx.a.workspaceId}/initiatives/roadmap-data`);
    expect(res.status).toBe(200);
    expect(res.body.data.swimLanes.length).toBeGreaterThan(0);
    for (const lane of res.body.data.swimLanes) expect(lane.planId).toBe(fx.a.planId);
  });
});


describe("roadmap release workflows", () => {
  it("rejects stale and unversioned replacements on built-in and named views", async () => {
    as(editorId);
    const named = (await request(app).post(A()).send({ name: "Zoom", viewType: "timeline" })).body.data;
    for (const id of [(await builtIn(fx.a.workspaceId)).id, named.id]) {
      const path = A() + "/" + id;
      const { revision, config } = (await request(app).get(path)).body.data;
      const narrowed = { ...config, filters: { statuses: ["in_progress"] } };
      await request(app).patch(path).send({ revision, config: narrowed }).expect(200);
      await request(app)
        .patch(path)
        .send({ revision, config: { ...config, zoom: "week" } })
        .expect(409);
      await request(app).patch(path).send({ config }).expect(409);
      expect((await rowOf(id)).config).toEqual(narrowed);
    }
  });
  it("keeps private filters with their creator, including viewers, and scopes the parent", async () => {
    as(viewerId);
    const roadmapId = (await builtIn(fx.a.workspaceId)).id;
    const path = A() + "/me/views";
    const input = { name: "Follow up", filters: { mine: true, blocked: true, search: "Checkout" }, roadmapId };
    const { body } = await request(app).post(path).send(input).expect(201);
    await request(app)
      .post(path)
      .send({ ...input, filters: { from: "2026-11-30", to: "2026-11-01" } })
      .expect(400);
    expect((await request(app).get(path)).body.data).toEqual([body.data]);
    as(editorId);
    expect((await request(app).get(path)).body.data).toEqual([]);
    await request(app)
      .delete(path + "/" + body.data.id)
      .expect(404);
    await request(app)
      .post(base(fx.b.workspaceId) + "/me/views")
      .send(input)
      .expect(404);
    as(viewerId);
    await request(app)
      .delete(path + "/" + body.data.id)
      .expect(200);
    expect((await request(app).get(path)).body.data).toEqual([]);
  });
  it("orders work independently, schedules once and never deletes the linked initiative", async () => {
    const path = A() + "/workspace/planning";
    const post = (revision: number, change: object) => request(app).post(path).send({ revision, change });
    const add = {
      action: "add",
      item: { kind: "idea", title: "Support refunds", horizon: "Next", reason: "Reduce churn" },
    };
    as(viewerId);
    await post(0, add).expect(403);
    await request(app).get(path).expect(200);
    as(editorId);
    await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));
    const first = (await post(0, add).expect(200)).body.data.items[0];
    expect(first.initiativeId).toBeUndefined();
    const id = first.id;
    await post(0, add).expect(409);
    await post(1, { action: "rank", initiativeId: fx.b.initiativeId, horizon: "Next", reason: "" }).expect(404);
    const other = (
      await post(1, { action: "rank", initiativeId: fx.a.initiativeId, horizon: "Next", reason: "" }).expect(200)
    ).body.data.items[1];
    await post(2, { action: "rank", initiativeId: fx.a.initiativeId, horizon: "Next", reason: "" }).expect(400);
    const moved = await post(2, { action: "move", id: other.id, rank: 1, horizon: "Next" }).expect(200);
    expect(moved.body.data.items.map((i: any) => i.id)).toEqual([other.id, id]);
    await post(3, {
      action: "add",
      item: { kind: "milestone", title: "Release", date: "2027-02-29", reason: "" },
    }).expect(400);
    await post(3, {
      action: "add",
      item: { kind: "milestone", title: "Release", date: "2027-02-28", reason: "" },
    }).expect(200);
    const schedule = { action: "schedule", id, startDate: "2027-01-10", endDate: "2027-02-05", keyResultId: fx.a.krId };
    await post(4, { ...schedule, keyResultId: fx.b.krId }).expect(404);
    await post(4, { ...schedule, endDate: "2027-01-02" }).expect(400);
    const pair = await Promise.all([post(4, schedule), post(4, schedule)]);
    expect(pair.map((r) => r.status).sort()).toEqual([200, 409]);
    const created = pair.find((r) => r.status === 200)!.body.data.items.find((i: any) => i.id === id).initiativeId;
    await post(5, schedule).expect(400);
    await post(5, { action: "move", id, horizon: "Later", rank: 1 }).expect(200);
    await post(6, { action: "remove", id }).expect(200);
    const [row] = await db.select().from(initiatives).where(eq(initiatives.id, created));
    expect(row).toMatchObject({ startDate: schedule.startDate, endDate: schedule.endDate, ownerId: editorId });
    expect(await db.select().from(initiativeKrLinks).where(eq(initiativeKrLinks.initiativeId, created))).toMatchObject([
      { keyResultId: fx.a.krId },
    ]);
    expect((await request(app).get(base(fx.b.workspaceId) + "/workspace/planning")).body.data.items).toEqual([]);
  });
  it("validates dates, exposes unlinked work, respects task and provider ownership", async () => {
    as(editorId);
    await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));
    const path = "/api/workspaces/" + fx.a.workspaceId + "/initiatives";
    const data = {
      title: "One day",
      startDate: "2026-02-28",
      endDate: "2026-02-28",
      keyResultIds: [fx.a.krId],
      status: "completed",
    };
    for (const endDate of ["2026-02-29", "2026-02-27", "invalid"])
      await request(app)
        .post(path)
        .send({ ...data, endDate })
        .expect(400);
    const row = (await request(app).post(path).send(data).expect(201)).body.data.initiative;
    expect(Number(row.progressPercentage)).toBe(100);
    const url = path + "/" + row.id;
    await request(app).patch(url).send({ startDate: "2026-03-01" }).expect(400);
    await db.delete(initiativeKrLinks).where(eq(initiativeKrLinks.initiativeId, row.id));
    const read = async () => (await request(app).get(path + "/roadmap-data")).body.data;
    expect((await read()).unlinkedInitiatives.map((i: any) => i.id)).toContain(row.id);
    await request(app).patch(url).send({ keyResultId: fx.a.krId }).expect(200);
    expect((await read()).unlinkedInitiatives.map((i: any) => i.id)).not.toContain(row.id);
    await db
      .insert(tasks)
      .values({
        workspaceId: fx.a.workspaceId,
        teamId: fx.a.teamId,
        number: 21,
        title: "Finish",
        initiativeId: row.id,
      });
    await request(app).patch(url).send({ progressPercentage: 50 }).expect(400);
    await db
      .update(initiatives)
      .set({ externalIntegrationType: "linear", externalIntegrationId: "test-sync" })
      .where(eq(initiatives.id, row.id));
    for (const field of [{ endDate: "2026-03-01" }, { status: "blocked" }, { progressPercentage: 80 }])
      await request(app).patch(url).send(field).expect(409);
  });
});

describe("roadmap review", () => {
  const review = (input: object) =>
    request(app)
      .post(A() + "/workspace/review")
      .send({ days: 30, ...input });
  it("rejects unknown work, foreign views, bad history periods and nonmembers", async () => {
    as(editorId);
    const foreign = await builtIn(fx.b.workspaceId);
    await review({ initiativeIds: [], roadmapId: foreign.id }).expect(404);
    await review({ initiativeIds: [fx.a.initiativeId, fx.b.initiativeId] }).expect(404);
    await review({ initiativeIds: [], days: -1 }).expect(400);
    await review({ initiativeIds: [], workspaceId: fx.b.workspaceId }).expect(400);
    as(fx.outsiderUserId);
    expect([403, 404]).toContain((await review({ initiativeIds: [] })).status);
  });

  it("allows viewers, groups delivery by real links and keeps private check-ins and raw audit payloads out", async () => {
    as(viewerId);
    const { workspaceId, teamId, initiativeId, krId } = fx.a;
    const [task] = await db
      .insert(tasks)
      .values({ workspaceId, teamId, initiativeId, number: 72, title: "Review fixture", status: "done" })
      .returning();
    const pr = {
      workspaceId,
      repoFullName: "org/sample",
      state: "merged" as const,
      mergedAt: new Date(),
      openedAt: new Date(),
      lastActivityAt: new Date(),
    };
    await db.insert(githubPullRequests).values([
      { ...pr, number: 1, title: "Direct evidence", taskId: task.id, keyResultId: krId },
      { ...pr, number: 2, title: "Context only", keyResultId: krId },
      { ...pr, number: 3, title: "Excluded", workspaceId: fx.b.workspaceId, taskId: task.id },
    ]);
    await db
      .insert(krCheckins)
      .values([
        ...Array.from({ length: 8 }, (_, i) => ({
          keyResultId: krId,
          userId: editorId,
          newValue: String(i),
          createdAt: new Date(2026, 0, i + 1),
          comment: "Excluded",
        })),
        { keyResultId: krId, userId: editorId, newValue: "999", visibility: "private", comment: "Excluded" },
      ]);
    await db
      .insert(auditLogs)
      .values({
        workspaceId,
        entityId: initiativeId,
        entityType: "initiative",
        action: "initiative_updated",
        metadata: { description: "Excluded", status: "blocked" },
      });
    await db
      .insert(initiativeDependencies)
      .values({ workspaceId, fromInitiativeId: fx.b.initiativeId, toInitiativeId: initiativeId });
    const res = await review({ initiativeIds: [initiativeId, initiativeId] }).expect(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const data = res.body.data;
    expect(data.work).toHaveLength(1);
    expect(data.tasks).toMatchObject([{ title: "Review fixture", status: "done" }]);
    expect(data.pulls).toHaveLength(2);
    expect(data.pulls.find((p: any) => p.number === 2).taskId).toBeNull();
    expect(data.outcomes[0].measurements.map((m: any) => Number(m.value))).toEqual([7, 6, 5, 4, 3, 2]);
    expect(data.changes.some((c: any) => c.detail === "Status blocked")).toBe(true);
    expect(JSON.stringify(data)).not.toContain("Excluded");
    expect(JSON.stringify(data)).not.toContain(fx.b.initiativeId);
    const empty = (await review({ initiativeIds: [] }).expect(200)).body.data;
    expect(empty).toMatchObject({ work: [], outcomes: [], changes: [], edges: [], tasks: [], pulls: [] });
  });

  it("preserves both sides of a date change, every saved revision, and planning movement after removal", async () => {
    as(editorId);
    const { workspaceId, initiativeId } = fx.a;
    const before = (await db.select().from(initiatives).where(eq(initiatives.id, initiativeId)))[0];
    const map = (await request(app).post(A()).send({ name: "Delivery review", viewType: "timeline" })).body.data;
    await request(app)
      .patch(A() + "/" + map.id)
      .send({ revision: 0, config: { zoom: "year" } })
      .expect(200);
    await request(app)
      .patch(A() + "/" + map.id)
      .send({ revision: 0, config: { zoom: "week" } })
      .expect(409);
    await request(app)
      .patch("/api/workspaces/" + workspaceId + "/initiatives/" + initiativeId)
      .send({ endDate: "2027-06-17" })
      .expect(200);
    const path = A() + "/workspace/planning";
    const post = async (change: object) => {
      const revision = (await request(app).get(path)).body.data.revision;
      return (await request(app).post(path).send({ revision, change }).expect(200)).body.data;
    };
    const added = await post({
      action: "add",
      item: { kind: "idea", title: "History fixture", horizon: "Next", reason: "Excluded reason" },
    });
    const id = added.items.find((i: any) => i.title === "History fixture").id;
    await post({ action: "move", id, horizon: "Now", rank: 1 });
    await post({ action: "edit", id, item: { kind: "idea", title: "Renamed fixture", horizon: "Now", reason: "" } });
    await post({ action: "remove", id });
    const milestone = { kind: "milestone", title: "History checkpoint", date: "2027-06-16", reason: "Excluded reason" };
    const addedDate = await post({ action: "add", item: milestone });
    const dateId = addedDate.items.find((i: any) => i.title === milestone.title).id;
    await post({ action: "edit", id: dateId, item: { ...milestone, date: "2027-06-17" } });
    await post({ action: "remove", id: dateId });
    const read = async (planning: boolean) =>
      (await review({ initiativeIds: [initiativeId], roadmapId: map.id, planning }).expect(200)).body.data.changes;
    const changes = await read(false);
    expect(changes.filter((c: any) => c.action === "Saved roadmap")).toMatchObject([
      { detail: "Zoom month → year · Revision 1" },
    ]);
    expect(changes.some((c: any) => c.detail === "Finish " + before.endDate + " → 2027-06-17")).toBe(true);
    expect(JSON.stringify(changes)).not.toContain("History fixture");
    const planning = await read(true);
    expect(planning.some((c: any) => c.subject === "History fixture" && c.detail.includes("→ Now #1"))).toBe(true);
    expect(planning.filter((c: any) => c.planningItemId === id).map((c: any) => c.action).sort()).toEqual([
      "Added idea", "Moved priority", "Removed priority only (no schedule change)", "Renamed priority",
    ]);
    expect(planning.filter((c: any) => c.planningItemId === dateId).map((c: any) => c.action).sort()).toEqual([
      "Added milestone", "Edited milestone", "Removed milestone",
    ]);
    expect(JSON.stringify(planning)).not.toContain("Excluded reason");
  });

  it("bounds the feed, excludes stale changes and keeps the selected history period", async () => {
    as(viewerId);
    const { workspaceId, initiativeId } = fx.a;
    const log = { workspaceId, entityId: initiativeId, entityType: "initiative", action: "initiative_updated" };
    await db
      .insert(auditLogs)
      .values(
        Array.from({ length: 102 }, (_, i) => ({
          ...log,
          createdAt: new Date(Date.now() - (i === 101 ? 95 : 15) * 86400000),
          metadata: { status: i === 101 ? "old_record" : "past_record" },
        })),
      );
    const latest = await review({ initiativeIds: [initiativeId], days: 7 }).expect(200);
    expect(JSON.stringify(latest.body.data.changes)).not.toContain("past record");
    const month = await review({ initiativeIds: [initiativeId], days: 30 }).expect(200);
    expect(month.body.data.moreHistory).toBe(true);
    expect(month.body.data.changes).toHaveLength(100);
    expect(JSON.stringify(month.body.data.changes)).toContain("past record");
    expect(JSON.stringify(month.body.data.changes)).not.toContain("old record");
  });
});
