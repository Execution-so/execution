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
import { auditLogs, roadmaps, users, workspaceMembers } from "@shared/schema";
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
    const res = await request(app).patch(`${A()}/${bi.id}`).send({ config: { groupBy: "team" } });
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

  // protects=audit is not flooded by config edits but a rename and another editor always log; fails_when=counts differ
  it("audits a rename always and config edits once per editor per 10 minutes", async () => {
    as(editorId);
    const { body } = await request(app).post(A()).send({ name: "Audited", viewType: "timeline" });
    const id = body.data.id;
    for (const z of ["week", "quarter", "year"]) await request(app).patch(`${A()}/${id}`).send({ config: { zoom: z } });
    expect(await audits(id, "roadmap.updated")).toHaveLength(1);
    await request(app).patch(`${A()}/${id}`).send({ name: "Audited 2" });
    expect(await audits(id, "roadmap.updated")).toHaveLength(2);
    as(editor2Id);
    await request(app).patch(`${A()}/${id}`).send({ config: { zoom: "month" } });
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
