/**
 * Route tests for the pulse.ts header-trust cluster (found by PR #200's
 * whole-branch review, backlog "Found by PR #200's whole-branch review" (1)).
 *
 * Bug class: the same as H7/H8 in notifications.ts. These routes ran
 * `requireAuth` only and read `req.headers["x-workspace-id"]` raw, so any
 * authenticated user could name ANY workspace id and read its insights, its
 * token usage, or create conversations inside it. On top of that,
 * `PATCH /insights/:insightId` and `PATCH /conversations/:id` updated by
 * primary key with no workspace predicate at all.
 *
 * Harness: identical to notifications.scoping.test.ts. The ABSENCE of
 * requireWorkspace is the bug, so we keep the REAL requireWorkspace (which
 * hits the real DB via getWorkspaceMember) and mock only requireAuth to
 * control who the caller is. Real-DB integration test: the DB stub alias only
 * intercepts the literal import strings "./db" / "../db" (see
 * vitest.config.ts), so we remap that stub module id back to the real db as
 * the FIRST mock.
 *
 * Every attack test asserts the status AND that the victim row is unchanged.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const authState = { userId: "" };

vi.mock("../middleware/auth", async (importOriginal) => {
  // Keep the REAL requireWorkspace - its absence is the bug under test.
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
// Real db import (see workspace-fixture.ts header for why the path is anchored
// like this rather than "../db" - that literal string hits the vitest alias).
import { db } from "../../server/db";
import { pulseInsights, pulseConversations } from "@shared/schema";
import { and, eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;
const insightA = randomUUID();
const insightB = randomUUID();
const convA = randomUUID();

async function insightRow(id: string) {
  const [row] = await db.select().from(pulseInsights).where(eq(pulseInsights.id, id));
  return row;
}

async function convRow(id: string) {
  const [row] = await db.select().from(pulseConversations).where(eq(pulseConversations.id, id));
  return row;
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.insert(pulseInsights).values([
    { id: insightA, workspaceId: fx.a.workspaceId, insightType: "risk", title: "A insight" },
    { id: insightB, workspaceId: fx.b.workspaceId, insightType: "risk", title: "B insight" },
  ]);
  await db.insert(pulseConversations).values({
    id: convA,
    workspaceId: fx.a.workspaceId,
    userId: fx.userId,
    phase: "chat",
    title: "original",
  });
  const pulseRouter = (await import("./pulse")).default;
  app = express();
  app.use(express.json());
  app.use("/api/pulse", pulseRouter);
}, 30_000);

afterAll(async () => {
  // pulse_insights / pulse_conversations cascade from the workspace delete.
  await fx.cleanup();
});

describe("GET /api/pulse/insights requires validated workspace membership", () => {
  it("returns 403 when the caller is not a member of the header's workspace", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app).get("/api/pulse/insights").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(403);
  });

  it("returns 400 when the x-workspace-id header is missing", async () => {
    authState.userId = fx.userId;
    const res = await request(app).get("/api/pulse/insights");
    expect(res.status).toBe(400);
  });

  it("returns only the member workspace's insights", async () => {
    authState.userId = fx.userId;
    const res = await request(app).get("/api/pulse/insights").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((i: { id: string }) => i.id)).toEqual([insightA]);
  });
});

describe("PATCH /api/pulse/insights/:insightId is workspace-scoped", () => {
  it("returns 403 for a non-member and leaves the insight unchanged", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app)
      .patch(`/api/pulse/insights/${insightA}`)
      .set("x-workspace-id", fx.a.workspaceId)
      .send({ isDismissed: true });
    expect(res.status).toBe(403);
    expect((await insightRow(insightA)).isDismissed).toBe(false);
  });

  it("returns 404 (not 403) for an insight the header's workspace does not own, and leaves it unchanged", async () => {
    authState.userId = fx.userId;
    const res = await request(app)
      .patch(`/api/pulse/insights/${insightA}`)
      .set("x-workspace-id", fx.b.workspaceId)
      .send({ isDismissed: true });
    expect(res.status).toBe(404);
    expect((await insightRow(insightA)).isDismissed).toBe(false);
  });

  it("updates the insight when the caller is a member of its own workspace", async () => {
    authState.userId = fx.userId;
    const res = await request(app)
      .patch(`/api/pulse/insights/${insightA}`)
      .set("x-workspace-id", fx.a.workspaceId)
      .send({ isDismissed: true });
    expect(res.status).toBe(200);
    expect((await insightRow(insightA)).isDismissed).toBe(true);
  });
});

describe("GET /api/pulse/usage requires validated workspace membership", () => {
  it("returns 403 when the caller is not a member of the header's workspace", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app).get("/api/pulse/usage").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(403);
  });

  it("returns usage for a member", async () => {
    authState.userId = fx.userId;
    const res = await request(app).get("/api/pulse/usage").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(200);
    expect(res.body.data.usage).toBeDefined();
  });
});

describe("GET /api/pulse/conversations requires validated workspace membership", () => {
  it("returns 403 when the caller is not a member of the header's workspace", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app).get("/api/pulse/conversations").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(403);
  });

  it("lists the member's conversations in that workspace", async () => {
    authState.userId = fx.userId;
    const res = await request(app).get("/api/pulse/conversations").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(200);
    expect(res.body.data.conversations.map((c: { id: string }) => c.id)).toContain(convA);
  });
});

describe("POST /api/pulse/conversations requires validated workspace membership", () => {
  it("returns 403 for a non-member and creates no conversation in that workspace", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app)
      .post("/api/pulse/conversations")
      .set("x-workspace-id", fx.a.workspaceId)
      .send({ title: "intruder" });
    expect(res.status).toBe(403);

    const rows = await db
      .select()
      .from(pulseConversations)
      .where(
        and(
          eq(pulseConversations.workspaceId, fx.a.workspaceId),
          eq(pulseConversations.userId, fx.outsiderUserId),
        ),
      );
    expect(rows).toHaveLength(0);
  });
});

describe("GET /api/pulse/conversations/:id/messages requires validated workspace membership", () => {
  it("returns 403 when the caller is not a member of the header's workspace", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app)
      .get(`/api/pulse/conversations/${convA}/messages`)
      .set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(403);
  });

  it("returns 404 for a conversation the header's workspace does not own", async () => {
    authState.userId = fx.userId;
    const res = await request(app)
      .get(`/api/pulse/conversations/${convA}/messages`)
      .set("x-workspace-id", fx.b.workspaceId);
    expect(res.status).toBe(404);
  });

  it("returns the messages for the owner in the conversation's own workspace", async () => {
    authState.userId = fx.userId;
    const res = await request(app)
      .get(`/api/pulse/conversations/${convA}/messages`)
      .set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(200);
    expect(res.body.data.conversationId).toBe(convA);
  });
});

describe("PATCH /api/pulse/conversations/:id (rename) is workspace-scoped", () => {
  it("returns 403 for a non-member and leaves the title unchanged", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app)
      .patch(`/api/pulse/conversations/${convA}`)
      .set("x-workspace-id", fx.a.workspaceId)
      .send({ title: "hijacked" });
    expect(res.status).toBe(403);
    expect((await convRow(convA)).title).toBe("original");
  });

  it("returns 404 (not 403) for a conversation the header's workspace does not own, and leaves the title unchanged", async () => {
    authState.userId = fx.userId;
    const res = await request(app)
      .patch(`/api/pulse/conversations/${convA}`)
      .set("x-workspace-id", fx.b.workspaceId)
      .send({ title: "hijacked" });
    expect(res.status).toBe(404);
    expect((await convRow(convA)).title).toBe("original");
  });

  it("renames the conversation for its owner in its own workspace", async () => {
    authState.userId = fx.userId;
    const res = await request(app)
      .patch(`/api/pulse/conversations/${convA}`)
      .set("x-workspace-id", fx.a.workspaceId)
      .send({ title: "renamed" });
    expect(res.status).toBe(200);
    expect((await convRow(convA)).title).toBe("renamed");
  });
});

describe("GET /api/pulse/conversation (legacy widget) requires validated workspace membership", () => {
  it("returns 403 for a non-member and creates no conversation for them in that workspace", async () => {
    authState.userId = fx.outsiderUserId;
    const res = await request(app).get("/api/pulse/conversation").set("x-workspace-id", fx.a.workspaceId);
    expect(res.status).toBe(403);

    const rows = await db
      .select()
      .from(pulseConversations)
      .where(
        and(
          eq(pulseConversations.workspaceId, fx.a.workspaceId),
          eq(pulseConversations.userId, fx.outsiderUserId),
        ),
      );
    expect(rows).toHaveLength(0);
  });
});
