/** Roadmap share routes against the real DB; real requireWorkspace, mocked requireAuth. */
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
import { findShareByToken } from "../lib/roadmaps/shares";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

const REFUSAL = "Roadmaps grouped by owner show people's names, so they cannot be shared. Change Group rows by to share.";
let fx: TwoWorkspaceFixture;
let app: express.Express;
const editorId = randomUUID();
const viewerId = randomUUID();
const as = (userId: string) => {
  authState.userId = userId;
};
const A = () => `/api/workspaces/${fx.a.workspaceId}/roadmaps`;
async function publish(id: string) {
  const path = `${A()}/${id}/share`;
  const preview = await request(app).get(path + "/preview");
  return request(app).post(path).send({ stamp: preview.body.data.stamp });
}
const mk = async (workspaceId: string, config: object = {}) =>
  (await db.insert(roadmaps).values({ workspaceId, name: "R", config }).returning({ id: roadmaps.id }))[0].id;
const audits = async (entityId: string, action: string) =>
  db.select().from(auditLogs).where(and(eq(auditLogs.entityId, entityId), eq(auditLogs.action, action)));

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.insert(users).values([editorId, viewerId].map((id) => ({ id, email: `rs-${id}@test.local`, fullName: "Rita Map", passwordHash: "x" })));
  await db.insert(workspaceMembers).values([
    { workspaceId: fx.a.workspaceId, userId: editorId, role: "editor" },
    { workspaceId: fx.a.workspaceId, userId: viewerId, role: "viewer" },
    { workspaceId: fx.b.workspaceId, userId: editorId, role: "editor" },
  ]);
  app = express();
  app.use(express.json());
  app.use("/api/workspaces/:workspaceId/roadmaps", (await import("./roadmaps")).default);
});
afterAll(async () => {
  await fx?.cleanup();
  await db.delete(users).where(inArray(users.id, [editorId, viewerId]));
});

describe("roadmap share routes", () => {
  it("a viewer cannot turn sharing on", async () => {
    const id = await mk(fx.a.workspaceId);
    as(viewerId);
    expect((await request(app).post(`${A()}/${id}/share`)).status).toBe(403);
  });

  it("an editor turns it on, a viewer reads shared, audit rows exist for on and off", async () => {
    const id = await mk(fx.a.workspaceId);
    as(editorId);
    const on = await publish(id);
    expect(on.status).toBe(200);
    expect(on.body.data.token.length).toBeGreaterThanOrEqual(43);
    as(viewerId);
    const got = await request(app).get(`${A()}/${id}/share`);
    expect(got.body.data.shared).toBe(true);
    expect((await request(app).get(`${A()}/${id}`)).body.data.shared).toBe(true);
    as(editorId);
    expect((await request(app).delete(`${A()}/${id}/share`)).status).toBe(200);
    expect((await request(app).get(`${A()}/${id}/share`)).body.data).toEqual({ shared: false, createdAt: null });
    expect(await audits(id, "roadmap.shared")).toHaveLength(1);
    expect(await audits(id, "roadmap.unshared")).toHaveLength(1);
    // A second unshare is a no-op, not a second event.
    expect((await request(app).delete(`${A()}/${id}/share`)).status).toBe(200);
    expect(await audits(id, "roadmap.unshared")).toHaveLength(1);
  });

  it("the list marks a shared roadmap shared and an unshared one not", async () => {
    const on = await mk(fx.a.workspaceId);
    const off = await mk(fx.a.workspaceId);
    as(editorId);
    await publish(on);
    const list = (await request(app).get(A())).body.data.roadmaps as { id: string; shared: boolean }[];
    expect(list.find((r) => r.id === on)?.shared).toBe(true);
    expect(list.find((r) => r.id === off)?.shared).toBe(false);
  });

  it("refuses an owner-grouped roadmap with 409, but turning off still works", async () => {
    const id = await mk(fx.a.workspaceId, { groupBy: "owner" });
    as(editorId);
    const res = await request(app).post(`${A()}/${id}/share`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(REFUSAL);
    expect((await request(app).delete(`${A()}/${id}/share`)).status).toBe(200);
  });

  it("another workspace's roadmap answers 404 and stays unshared", async () => {
    const id = await mk(fx.b.workspaceId);
    as(editorId);
    expect((await request(app).post(`${A()}/${id}/share`)).status).toBe(404);
    expect((await request(app).get(`${A()}/${id}/share`)).status).toBe(404);
    expect((await request(app).delete(`${A()}/${id}/share`)).status).toBe(404);
    const other = await request(app).get(`/api/workspaces/${fx.b.workspaceId}/roadmaps/${id}/share`);
    expect(other.body.data.shared).toBe(false);
  });

  it("default shares the built-in roadmap under its real id", async () => {
    as(editorId);
    await request(app).get(A());
    const { token } = (await publish("default")).body.data;
    const [built] = await db.select().from(roadmaps).where(and(eq(roadmaps.workspaceId, fx.a.workspaceId), eq(roadmaps.isBuiltIn, true)));
    expect((await findShareByToken(token))?.roadmapId).toBe(built.id);
  });

  it("two turn-ons at once both answer 200 and only the later token works", async () => {
    const id = await mk(fx.a.workspaceId);
    as(editorId);
    const [r1, r2] = await Promise.all([publish(id), publish(id)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const works = [await findShareByToken(r1.body.data.token), await findShareByToken(r2.body.data.token)].filter(Boolean);
    expect(works).toHaveLength(1);
  });
});

it("rejects stale, missing and disabled previews", async () => {
  as(editorId);
  const id = await mk(fx.a.workspaceId);
  const path = A() + "/" + id + "/share";
  const { stamp } = (await request(app).get(path + "/preview")).body.data;
  await request(app).post(path).send({}).expect(409);
  await db.update(roadmaps).set({ name: "Changed" }).where(eq(roadmaps.id, id));
  await request(app).post(path).send({ stamp }).expect(409);
  vi.stubEnv("DISABLE_ROADMAP_SHARING", "true");
  try {
    await request(app)
      .get(path + "/preview")
      .expect(403);
    await request(app).post(path).send({ stamp }).expect(403);
  } finally {
    vi.unstubAllEnvs();
  }
});
