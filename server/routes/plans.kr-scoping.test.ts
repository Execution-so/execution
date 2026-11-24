/**
 * Route tests for C3: KR update/delete/check-in routes in plans.ts.
 *
 * `getKeyResult(id)` looks up by primary key only, so PATCH/DELETE
 * /:planId/key-results/:keyResultId and GET/POST .../checkins never verified
 * the KR belonged to the caller's workspace. An editor in workspace B could
 * target workspace A's keyResultId (guessable via sequential UUIDs or a
 * leaked link) under their own plan URL and read/rewrite/delete it.
 *
 * Real-DB integration test (matches server/storage-scoped.test.ts pattern):
 * the DB stub alias only intercepts the literal import strings "./db" /
 * "../db" (see vitest.config.ts), so we remap that stub module id back to
 * the real db as the FIRST mock — this is what makes the test prove the SQL
 * WHERE clause carries a workspace filter, not just app-layer logic.
 */
import "dotenv/config";
import { randomUUID } from "crypto";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

// Prevent strategy_events rows from leaking out of this test run.
vi.mock("../lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

// Mutable auth state: each test sets which workspace the caller is acting as.
// This is what lets us simulate "an editor in workspace B targets a row in A".
const authState = { userId: "u-1", workspaceId: "" };

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: authState.userId };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = authState.workspaceId;
    req.workspaceRole = "editor";
    next();
  },
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { getKeyResultInWorkspace, getObjectiveInWorkspace } from "../storage-scoped";
import { getKRCheckins } from "../storage";
// Real db import (see workspace-fixture.ts header for why the path is anchored
// like this rather than "../db" - that literal string hits the vitest alias).
import { db } from "../../server/db";
import { keyResults, krRelationships, plans } from "@shared/schema";
import { and, eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  const plansRouter = (await import("./plans")).default;
  app = express();
  app.use(express.json());
  app.use("/api/plans", plansRouter);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("C3: KR routes are workspace-scoped", () => {
  it("returns 404 when patching a KR belonging to another workspace, and leaves it unchanged", async () => {
    // Caller is a legitimate editor in workspace B, targeting workspace A's KR
    // under their own workspace's plan URL. This is the C3 attack exactly.
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app)
      .patch(`/api/plans/${fx.b.planId}/key-results/${fx.a.krId}`)
      .send({ title: "Hijacked" });

    expect(res.status).toBe(404);

    // Both halves matter: rejected AND the victim row is untouched. A route
    // that writes first and 404s afterwards would pass a status-only assertion.
    const kr = await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId);
    expect(kr?.title).not.toBe("Hijacked");
    expect(kr?.title).toBe("KR");
  });

  it("returns 404 when deleting a KR belonging to another workspace, and it still exists", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).delete(
      `/api/plans/${fx.b.planId}/key-results/${fx.a.krId}`,
    );

    expect(res.status).toBe(404);

    const kr = await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId);
    expect(kr).toBeDefined();
    expect(kr?.id).toBe(fx.a.krId);
  });

  it("returns 404 for GET checkins on a KR belonging to another workspace", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).get(
      `/api/plans/${fx.b.planId}/key-results/${fx.a.krId}/checkins`,
    );

    expect(res.status).toBe(404);
    // A 200 leaking A's check-in array would also fail the assertion above,
    // but assert the shape too so a future "empty 200" regression is caught.
    expect(res.body.data).toBeUndefined();
  });

  it("returns 404 for POST checkins on a KR belonging to another workspace, and creates no row", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app)
      .post(`/api/plans/${fx.b.planId}/key-results/${fx.a.krId}/checkins`)
      .send({ newValue: 42 });

    expect(res.status).toBe(404);

    const checkins = await getKRCheckins(fx.a.krId, fx.a.workspaceId);
    expect(checkins).toHaveLength(0);
  });

  it("allows the owning workspace to patch its own KR (200, mock chain sanity check)", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const res = await request(app)
      .patch(`/api/plans/${fx.a.planId}/key-results/${fx.a.krId}`)
      .send({ title: "Updated By Owner" });

    expect(res.status).toBe(200);

    const kr = await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId);
    expect(kr?.title).toBe("Updated By Owner");
  });
});

describe("C4: objective update/delete and KR create are workspace-scoped", () => {
  it("returns 404 when patching an objective belonging to another workspace, and leaves it unchanged", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app)
      .patch(`/api/plans/${fx.a.planId}/objectives/${fx.a.objectiveId}`)
      .send({ title: "Hijacked" });

    expect(res.status).toBe(404);

    const obj = await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId);
    expect(obj?.title).not.toBe("Hijacked");
    expect(obj?.title).toBe("Objective");
  });

  it("returns 404 when creating a KR under another workspace's objective, and creates no row", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app)
      .post(`/api/plans/${fx.a.planId}/objectives/${fx.a.objectiveId}/key-results`)
      .send({ title: "Injected KR", ownerId: fx.userId });

    expect(res.status).toBe(404);

    const rows = await db.select().from(keyResults).where(eq(keyResults.objectiveId, fx.a.objectiveId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(fx.a.krId);
  });

  it("returns 404 when deleting an objective belonging to another workspace, and it still exists", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).delete(
      `/api/plans/${fx.a.planId}/objectives/${fx.a.objectiveId}`,
    );

    expect(res.status).toBe(404);

    const obj = await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId);
    expect(obj).toBeDefined();
    expect(obj?.id).toBe(fx.a.objectiveId);
  });

  it("allows the owning workspace to patch its own objective (200, mock chain sanity check)", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const res = await request(app)
      .patch(`/api/plans/${fx.a.planId}/objectives/${fx.a.objectiveId}`)
      .send({ title: "Updated By Owner" });

    expect(res.status).toBe(200);

    const obj = await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId);
    expect(obj?.title).toBe("Updated By Owner");
  });
});

describe("C5: KR relationship routes are workspace-scoped", () => {
  it("rejects a KR relationship pointing at another workspace's KR, and inserts no row", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app)
      .post(`/api/plans/kr-relationships`)
      .send({ krId: fx.b.krId, relatedKrId: fx.a.krId, relationshipType: "parent" });

    expect(res.status).toBe(404);

    const rows = await db
      .select()
      .from(krRelationships)
      .where(and(eq(krRelationships.krId, fx.b.krId), eq(krRelationships.relatedKrId, fx.a.krId)));
    expect(rows).toHaveLength(0);
  });

  it("rejects a self-referencing KR relationship with 400", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const res = await request(app)
      .post(`/api/plans/kr-relationships`)
      .send({ krId: fx.a.krId, relatedKrId: fx.a.krId, relationshipType: "related" });

    expect(res.status).toBe(400);
  });

  it("returns 404 when workspace B deletes a relationship inside workspace A, and the row still exists", async () => {
    const secondKrId = randomUUID();
    await db.insert(keyResults).values({
      id: secondKrId,
      objectiveId: fx.a.objectiveId,
      title: "Second KR",
      ownerId: fx.userId,
    });
    const [rel] = await db
      .insert(krRelationships)
      .values({ krId: fx.a.krId, relatedKrId: secondKrId, relationshipType: "related" })
      .returning();

    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).delete(`/api/plans/kr-relationships/${rel!.id}`);

    expect(res.status).toBe(404);

    const stillThere = await db.select().from(krRelationships).where(eq(krRelationships.id, rel!.id));
    expect(stillThere).toHaveLength(1);
  });
});

// Last in the file on purpose: it adds an objective to workspace B's plan.
describe("measures only plans", () => {
  const measuresOnly = async () =>
    (await db.select({ flag: plans.measuresOnly }).from(plans).where(eq(plans.id, fx.b.planId)))[0]?.flag;

  it("another workspace cannot add an objective, and the plan stays measures only", async () => {
    await db.update(plans).set({ measuresOnly: true }).where(eq(plans.id, fx.b.planId));
    authState.workspaceId = fx.a.workspaceId;

    const res = await request(app).post(`/api/plans/${fx.b.planId}/objectives`).send({ title: "Injected" });

    expect(res.status).toBe(404);
    expect(await measuresOnly()).toBe(true);
  });

  it("adding an objective turns the objectives layer on", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).post(`/api/plans/${fx.b.planId}/objectives`).send({ title: "Grow revenue" });

    expect(res.status).toBe(201);
    expect(await measuresOnly()).toBe(false);
  });
});
