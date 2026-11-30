/**
 * Route tests for the initiative PATCH that swaps the Key Result in one
 * transaction (keyResultId), the Undo guard (expected), and the atomic POST.
 * Real-DB harness, same shape as initiatives.kr-link-scoping.test.ts.
 */
import "dotenv/config";
import { randomUUID } from "crypto";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

vi.mock("../lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

vi.mock("../edition-pace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../edition-pace")>()),
  markPlanNarrativeStaleForEntities: vi.fn(async () => {}),
  markKrNarrativeStaleForEntities: vi.fn(async () => {}),
  recomputeDrift: vi.fn(async () => {}),
}));

const authState = { userId: "", workspaceId: "", role: "editor" };

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: authState.userId, fullName: "Test User", email: "u-1@test.local" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = authState.workspaceId;
    req.workspaceRole = authState.role;
    next();
  },
  requireEditor: (_req: any, res: any, next: any) =>
    authState.role === "viewer"
      ? res.status(403).json({ success: false, error: "Forbidden" })
      : next(),
}));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { teams, initiatives, keyResults, initiativeKrLinks, auditLogs } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import {
  markPlanNarrativeStaleForEntities,
  markKrNarrativeStaleForEntities,
  recomputeDrift,
} from "../edition-pace";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  authState.userId = fx.userId;
  authState.workspaceId = fx.a.workspaceId;
  const initiativesRouter = (await import("./initiatives")).default;
  app = express();
  app.use(express.json());
  app.use("/api/initiatives", initiativesRouter);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  // Back to the seeded state: linked to krA, default fields, editor in A.
  authState.workspaceId = fx.a.workspaceId;
  authState.role = "editor";
  await db.delete(initiativeKrLinks).where(eq(initiativeKrLinks.initiativeId, fx.a.initiativeId));
  await db.insert(initiativeKrLinks).values({ initiativeId: fx.a.initiativeId, keyResultId: fx.a.krId });
  await db
    .update(initiatives)
    .set({ status: "not_started", progressPercentage: "0", startDate: "2026-01-01", endDate: "2026-12-31" })
    .where(eq(initiatives.id, fx.a.initiativeId));
  await db.delete(auditLogs).where(eq(auditLogs.workspaceId, fx.a.workspaceId));
});

async function insertKr(objectiveId: string, title: string): Promise<string> {
  const id = randomUUID();
  await db.insert(keyResults).values({ id, objectiveId, title, ownerId: fx.userId });
  return id;
}

async function linkIds(initiativeId = fx.a.initiativeId): Promise<string[]> {
  const rows = await db
    .select()
    .from(initiativeKrLinks)
    .where(eq(initiativeKrLinks.initiativeId, initiativeId));
  return rows.map((r) => r.keyResultId);
}

async function row(initiativeId = fx.a.initiativeId) {
  const [r] = await db.select().from(initiatives).where(eq(initiatives.id, initiativeId));
  return r;
}

async function audits(action: string) {
  return db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.workspaceId, fx.a.workspaceId), eq(auditLogs.action, action)));
}

/** Makes every db.transaction hand its callback a tx whose link insert throws. */
function failLinkInsert() {
  const original = db.transaction.bind(db);
  vi.spyOn(db, "transaction").mockImplementation(((cb: any, cfg?: any) =>
    original(
      (tx: any) =>
        cb(
          new Proxy(tx, {
            get(t, p) {
              const v = Reflect.get(t, p);
              if (p === "insert") {
                return (table: unknown) => {
                  if (table === initiativeKrLinks) throw new Error("insert failed");
                  return v.call(t, table);
                };
              }
              return typeof v === "function" ? v.bind(t) : v;
            },
          }),
        ),
      cfg,
    )) as any);
}

const url = () => `/api/initiatives/${fx.a.initiativeId}`;

describe("PATCH /initiatives/:id keyResultId", () => {
  it("moves the link to the new Key Result", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    const res = await request(app).patch(url()).send({ keyResultId: krB });
    expect(res.status).toBe(200);
    expect(res.body.data.initiative.previousKeyResultId).toBeUndefined();
    expect(await linkIds()).toEqual([krB]);
  });

  it("applies the other fields in the same request", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    const res = await request(app)
      .patch(url())
      .send({ keyResultId: krB, startDate: "2026-12-01", endDate: "2026-12-10" });
    expect(res.status).toBe(200);
    const r = await row();
    expect(String(r.startDate).slice(0, 10)).toBe("2026-12-01");
    expect(String(r.endDate).slice(0, 10)).toBe("2026-12-10");
    expect(await linkIds()).toEqual([krB]);
  });

  it("is a no-op for the current Key Result", async () => {
    const res = await request(app).patch(url()).send({ keyResultId: fx.a.krId });
    expect(res.status).toBe(200);
    expect(await linkIds()).toEqual([fx.a.krId]);
    expect(await audits("initiative.key_result_changed")).toHaveLength(0);
  });

  it("returns 404 for a Key Result in another workspace", async () => {
    const res = await request(app)
      .patch(url())
      .send({ keyResultId: fx.b.krId, endDate: "2026-06-01" });
    expect(res.status).toBe(404);
    expect(await linkIds()).toEqual([fx.a.krId]);
    expect(String((await row()).endDate).slice(0, 10)).toBe("2026-12-31");
  });

  it("returns 403 for a viewer", async () => {
    authState.role = "viewer";
    const krB = await insertKr(fx.a.objectiveId, "B");
    const res = await request(app).patch(url()).send({ keyResultId: krB });
    expect(res.status).toBe(403);
    expect(await linkIds()).toEqual([fx.a.krId]);
  });

  it("returns 400 and changes nothing when an assignee is not a workspace member", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    const res = await request(app)
      .patch(url())
      .send({ keyResultId: krB, assigneeIds: [fx.outsiderUserId] });
    expect(res.status).toBe(400);
    expect(await linkIds()).toEqual([fx.a.krId]);
  });

  it("rolls back everything when the insert fails", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    failLinkInsert();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(app).patch(url()).send({ keyResultId: krB, status: "blocked" });
    expect(res.status).toBe(500);
    expect(await linkIds()).toEqual([fx.a.krId]);
    expect((await row()).status).toBe("not_started");
  });

  it("two concurrent swaps to different Key Results end with exactly one link", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    const krC = await insertKr(fx.a.objectiveId, "C");
    const [r1, r2] = await Promise.all([
      request(app).patch(url()).send({ keyResultId: krB }),
      request(app).patch(url()).send({ keyResultId: krC }),
    ]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const links = await linkIds();
    expect(links).toHaveLength(1);
    const entries = (await audits("initiative.key_result_changed")).map((a: any) => a.metadata);
    expect(entries).toHaveLength(2);
    const first = entries.find((m: any) => m.from === fx.a.krId);
    const second = entries.find((m: any) => m.from !== fx.a.krId);
    expect(first).toBeTruthy();
    expect(second.from).toBe(first.to);
    expect(second.to).toBe(links[0]);
  });

  it("writes one initiative.key_result_changed audit entry with old and new ids", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    await request(app).patch(url()).send({ keyResultId: krB });
    const entries = await audits("initiative.key_result_changed");
    expect(entries).toHaveLength(1);
    expect((entries[0] as any).metadata).toEqual({ from: fx.a.krId, to: krB });
  });

  it("marks narratives stale for the old and the new Key Result and fires one drift recompute", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    await request(app).patch(url()).send({ keyResultId: krB });
    await new Promise((r) => setTimeout(r, 50));
    // once before the transaction (old link), once after commit (new link)
    expect(markPlanNarrativeStaleForEntities).toHaveBeenCalledTimes(2);
    expect(markKrNarrativeStaleForEntities).toHaveBeenCalledTimes(2);
    expect(recomputeDrift).toHaveBeenCalledTimes(1);
  });
});

describe("PATCH /initiatives/:id expected (E7)", () => {
  it("updates when expected matches", async () => {
    const res = await request(app)
      .patch(url())
      .send({
        status: "in_progress",
        expected: {
          keyResultId: fx.a.krId,
          status: "not_started",
          progressPercentage: 0,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
      });
    expect(res.status).toBe(200);
    expect((await row()).status).toBe("in_progress");
  });

  it.each([
    ["status", { status: "blocked" }],
    ["progress", { progressPercentage: 40 }],
    ["keyResultId", { keyResultId: randomUUID() }],
  ])("answers 409 and changes nothing when %s differs", async (_n, expected) => {
    const res = await request(app).patch(url()).send({ status: "completed", expected });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ success: false, error: "changed" });
    expect((await row()).status).toBe("not_started");
    expect(await audits("initiative_updated")).toHaveLength(0);
  });

  it("checks expected against the pre-swap state, then swaps", async () => {
    const krB = await insertKr(fx.a.objectiveId, "B");
    const res = await request(app)
      .patch(url())
      .send({ keyResultId: krB, expected: { keyResultId: fx.a.krId } });
    expect(res.status).toBe(200);
    expect(await linkIds()).toEqual([krB]);
  });

  it("behaves as today without expected", async () => {
    const res = await request(app).patch(url()).send({ status: "blocked" });
    expect(res.status).toBe(200);
    expect((await row()).status).toBe("blocked");
  });
});

describe("POST /initiatives is atomic (R6)", () => {
  it("creates no initiative when the link insert fails", async () => {
    const title = `Atomic ${randomUUID()}`;
    // The route files a new initiative under the workspace's default team.
    await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));
    failLinkInsert();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(app)
      .post("/api/initiatives")
      .send({ title, startDate: "2026-01-01", endDate: "2026-12-31", keyResultIds: [fx.a.krId] });
    expect(res.body.error).toBe("Failed to create initiative");
    expect(res.status).toBe(500);
    const rows = await db
      .select()
      .from(initiatives)
      .where(and(eq(initiatives.workspaceId, fx.a.workspaceId), eq(initiatives.title, title)));
    expect(rows).toHaveLength(0);
  });
});
