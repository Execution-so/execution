/**
 * Route tests for H5/H6: initiative-to-KR link/unlink routes in initiatives.ts.
 *
 * H5: POST /:initiativeId/link-kr/:keyResultId checked the initiative's
 * workspace but not the KR's, so linking a foreign KR turned a later GET
 * /:initiativeId into a cross-workspace read primitive. The bare insert also
 * allowed a second link, breaking the documented 1:1 invariant.
 *
 * H6: DELETE /:initiativeId/link-kr/:keyResultId never loaded the initiative
 * or checked workspaceId, and nothing stopped removing an initiative's only
 * KR link.
 *
 * Final-review fix wave: the H6 "must keep >=1 link" guard on DELETE made the
 * client's unlink-then-link KR-change flow impossible - every initiative has
 * exactly one link, so the guard always fired. The fix removes that guard and
 * instead makes POST link-kr the enforcement point: linking the initiative's
 * current KR again is a no-op, linking a DIFFERENT KR while one is already
 * linked is rejected with 400, and unlinking down to zero is allowed.
 *
 * Real-DB integration test (matches server/routes/plans.kr-scoping.test.ts
 * pattern): the DB stub alias only intercepts the literal import strings
 * "./db" / "../db" (see vitest.config.ts), so we remap that stub module id
 * back to the real db as the FIRST mock - this is what makes the test prove
 * the SQL WHERE clause carries a workspace filter, not just app-layer logic.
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
    req.user = { id: authState.userId, fullName: "Test User", email: "u-1@test.local" };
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
import { getInitiativeKrLinksInWorkspace } from "../storage-scoped";
// Real db import (see workspace-fixture.ts header for why the path is anchored
// like this rather than "../db" - that literal string hits the vitest alias).
import { db } from "../../server/db";
import { initiatives, objectives, keyResults } from "@shared/schema";
import { eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  const initiativesRouter = (await import("./initiatives")).default;
  app = express();
  app.use(express.json());
  app.use("/api/initiatives", initiativesRouter);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

/** Inserts a fresh KR under the given objective, for tests that need a second/third/... KR. */
async function insertKr(objectiveId: string, title: string): Promise<string> {
  const id = randomUUID();
  await db.insert(keyResults).values({ id, objectiveId, title, ownerId: fx.userId });
  return id;
}

describe("H5: initiative-to-KR link route is workspace-scoped", () => {
  it("returns 404 when linking an initiative to another workspace's KR, and inserts no link", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).post(
      `/api/initiatives/${fx.b.initiativeId}/link-kr/${fx.a.krId}`,
    );

    expect(res.status).toBe(404);

    const links = await getInitiativeKrLinksInWorkspace(fx.b.initiativeId, fx.b.workspaceId);
    expect(links.map((l) => l.keyResultId)).not.toContain(fx.a.krId);
  });
});

describe("H6: initiative-to-KR unlink route is workspace-scoped", () => {
  it("returns 404 when unlinking a KR from another workspace's initiative, and the link survives", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const res = await request(app).delete(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${fx.a.krId}`,
    );

    expect(res.status).toBe(404);

    const links = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(links).toHaveLength(1);
  });

  it("unlinks the initiative's only KR link, then links a new KR - the client's KR-change order", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const unlinkRes = await request(app).delete(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${fx.a.krId}`,
    );
    expect(unlinkRes.status).toBe(200);

    const afterUnlink = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(afterUnlink).toHaveLength(0);

    const newKrId = await insertKr(fx.a.objectiveId, "Second KR");

    const linkRes = await request(app).post(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${newKrId}`,
    );
    expect(linkRes.status).toBe(200);

    const links = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(links).toHaveLength(1);
    expect(links[0]?.keyResultId).toBe(newKrId);
  });
});

describe("H5: initiative-create route scopes every keyResultIds entry", () => {
  it("returns 404 when creating an initiative linked to another workspace's KR, and inserts no initiative", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const title = `Injected ${randomUUID()}`;
    const res = await request(app).post("/api/initiatives").send({
      title,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      keyResultIds: [fx.a.krId],
    });

    expect(res.status).toBe(404);

    const rows = await db.select().from(initiatives).where(eq(initiatives.title, title));
    expect(rows).toHaveLength(0);
  });
});

describe("positive path: unlink then link succeeds (product KR-change order)", () => {
  it("unlinks the initiative's current KR, then links a new one, leaving exactly one link", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const before = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(before).toHaveLength(1);
    const currentKrId = before[0]!.keyResultId;

    const unlinkRes = await request(app).delete(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${currentKrId}`,
    );
    expect(unlinkRes.status).toBe(200);

    const newKrId = await insertKr(fx.a.objectiveId, "Third KR");

    const linkRes = await request(app).post(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${newKrId}`,
    );
    expect(linkRes.status).toBe(200);

    const links = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(links).toHaveLength(1);
    expect(links[0]?.keyResultId).toBe(newKrId);
  });
});

describe("POST link-kr while the initiative is already linked", () => {
  it("rejects linking a different KR and leaves the original link untouched", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const before = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(before).toHaveLength(1);
    const originalKrId = before[0]!.keyResultId;

    const otherKrId = await insertKr(fx.a.objectiveId, "Fourth KR");

    const res = await request(app).post(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${otherKrId}`,
    );
    expect(res.status).toBe(400);

    const links = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(links).toHaveLength(1);
    expect(links[0]?.keyResultId).toBe(originalKrId);
  });

  it("accepts re-linking the same KR as a no-op", async () => {
    authState.workspaceId = fx.a.workspaceId;

    const before = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(before).toHaveLength(1);
    const currentKrId = before[0]!.keyResultId;

    const res = await request(app).post(
      `/api/initiatives/${fx.a.initiativeId}/link-kr/${currentKrId}`,
    );
    expect(res.status).toBe(200);

    const links = await getInitiativeKrLinksInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(links).toHaveLength(1);
    expect(links[0]?.keyResultId).toBe(currentKrId);
  });
});
