/**
 * GET /key-results/:keyResultId in initiatives.ts: the initiatives linked to
 * one Key Result (the Key Result sheet's "Linked work" list).
 *
 * Real-DB test, same shape as initiatives.kr-link-scoping.test.ts: the db
 * stub is remapped to the real db so the workspace filter is proved in SQL,
 * against a Key Result that lives in a second workspace.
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
import { db } from "../../server/db";
import { initiatives, initiativeKrLinks } from "@shared/schema";

let fx: TwoWorkspaceFixture;
let app: express.Express;
let limit: number;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  const mod = await import("./initiatives");
  limit = mod.KR_INITIATIVES_LIMIT;
  app = express();
  app.use(express.json());
  app.use("/api/initiatives", mod.default);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("GET /key-results/:keyResultId", () => {
  it("lists the Key Result's initiatives with what a row needs", async () => {
    authState.workspaceId = fx.a.workspaceId;
    // Bad data on purpose: workspace B's initiative linked to workspace A's
    // Key Result. The list must still hold workspace A's rows only.
    await db
      .insert(initiativeKrLinks)
      .values({ initiativeId: fx.b.initiativeId, keyResultId: fx.a.krId });

    const res = await request(app).get(`/api/initiatives/key-results/${fx.a.krId}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        initiatives: [
          {
            id: fx.a.initiativeId,
            title: "Initiative",
            status: "not_started",
            startDate: "2026-01-01",
            endDate: "2026-12-31",
          },
        ],
      },
    });
  });

  it("answers 404 for another workspace's Key Result, the same as a missing one", async () => {
    authState.workspaceId = fx.b.workspaceId;

    const foreign = await request(app).get(`/api/initiatives/key-results/${fx.a.krId}`);
    const missing = await request(app).get(`/api/initiatives/key-results/${randomUUID()}`);

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
    expect(foreign.body).toEqual({ success: false, error: "Key result not found" });
  });

  it("returns at most the limit, newest first", async () => {
    authState.workspaceId = fx.a.workspaceId;
    // limit + 1 newer rows: the fixture's own initiative (created now) is the
    // oldest of all, so it and the oldest new row fall outside the list.
    const base = Date.UTC(2030, 0, 1);
    const rows = Array.from({ length: limit + 1 }, (_, i) => ({
      id: randomUUID(),
      workspaceId: fx.a.workspaceId,
      teamId: fx.a.teamId,
      title: `Bound ${i}`,
      ownerId: fx.userId,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      createdAt: new Date(base + i * 1000),
    }));
    await db.insert(initiatives).values(rows);
    await db
      .insert(initiativeKrLinks)
      .values(rows.map((r) => ({ initiativeId: r.id, keyResultId: fx.a.krId })));

    const res = await request(app).get(`/api/initiatives/key-results/${fx.a.krId}`);

    expect(res.status).toBe(200);
    const titles = res.body.data.initiatives.map((i: { title: string }) => i.title);
    expect(titles).toHaveLength(limit);
    expect(titles[0]).toBe(`Bound ${limit}`);
    expect(titles[limit - 1]).toBe("Bound 1");
  });
});
