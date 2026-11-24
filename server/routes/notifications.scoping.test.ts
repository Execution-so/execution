/**
 * Route tests for H7/H8: notifications.ts imported `requireWorkspace` but
 * never used it. Every route ran `requireAuth` only and read
 * `req.headers["x-workspace-id"]` raw with no membership check, so any
 * authenticated caller could pick an arbitrary workspace id (H7) and, on top
 * of that, `getKeyResult`/`getInitiative` looked up by primary key only, so
 * even a real member of some workspace could target another workspace's row
 * (L42's scoping bug, layered under H7).
 *
 * This harness differs from the Task 3-6 pattern (plans.kr-scoping.test.ts,
 * initiatives.kr-link-scoping.test.ts): there `requireWorkspace` was already
 * in the chain and got mocked like everything else. Here its ABSENCE is the
 * bug, so mocking it to always pass would defeat the test. We keep the REAL
 * requireWorkspace (which hits the real DB via getWorkspaceMember) and mock
 * only requireAuth to control who the caller is.
 *
 * Real-DB integration test (matches server/storage-scoped.test.ts pattern):
 * the DB stub alias only intercepts the literal import strings "./db" /
 * "../db" (see vitest.config.ts), so we remap that stub module id back to
 * the real db as the FIRST mock.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

// request-initiative-update dynamically imports this to email the owner
// (server/lib/email.ts -> Resend). RESEND_API_KEY is set in .env, so the
// unmocked module would fire a real network call for a fake test address.
// storage/db are intentionally left real - this is the only network seam.
vi.mock("../lib/email", () => ({
  sendEmail: vi.fn(),
}));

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
import { sendEmail } from "../lib/email";
// Real db import (see workspace-fixture.ts header for why the path is anchored
// like this rather than "../db" - that literal string hits the vitest alias).
import { db } from "../../server/db";
import { notifications, initiatives } from "@shared/schema";
import { eq } from "drizzle-orm";

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  const notificationsRouter = (await import("./notifications")).default;
  app = express();
  app.use(express.json());
  app.use("/api/notifications", notificationsRouter);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("H7: request-checkin requires validated workspace membership", () => {
  it("returns 403 when the caller is not a member of the header's workspace", async () => {
    authState.userId = fx.outsiderUserId;

    const res = await request(app)
      .post(`/api/notifications/request-checkin/${fx.a.krId}`)
      .set("x-workspace-id", fx.a.workspaceId);

    expect(res.status).toBe(403);
  });

  it("returns 404 for a KR the header's workspace does not own, and creates no notification", async () => {
    authState.userId = fx.userId;

    const res = await request(app)
      .post(`/api/notifications/request-checkin/${fx.a.krId}`)
      .set("x-workspace-id", fx.b.workspaceId);

    expect(res.status).toBe(404);

    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.relatedEntityId, fx.a.krId));
    expect(rows).toHaveLength(0);
  });

  it("returns 400 when the x-workspace-id header is missing", async () => {
    authState.userId = fx.userId;

    const res = await request(app).post(`/api/notifications/request-checkin/${fx.a.krId}`);

    expect(res.status).toBe(400);
  });

  it("sends the check-in notification when the caller is a member of the KR's own workspace", async () => {
    authState.userId = fx.userId;

    const res = await request(app)
      .post(`/api/notifications/request-checkin/${fx.a.krId}`)
      .set("x-workspace-id", fx.a.workspaceId);

    expect(res.status).toBe(200);

    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.relatedEntityId, fx.a.krId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(fx.userId); // fx.a's KR owner is the shared SYS user
    expect(rows[0]?.workspaceId).toBe(fx.a.workspaceId);
  });
});

describe("H8: request-initiative-update requires validated workspace membership", () => {
  it("returns 403 when the caller is not a member of the header's workspace", async () => {
    authState.userId = fx.outsiderUserId;

    const res = await request(app)
      .post(`/api/notifications/request-initiative-update/${fx.a.initiativeId}`)
      .set("x-workspace-id", fx.a.workspaceId);

    expect(res.status).toBe(403);
  });

  it("returns 404 (not 403) for an initiative the header's workspace does not own", async () => {
    authState.userId = fx.userId;

    const res = await request(app)
      .post(`/api/notifications/request-initiative-update/${fx.a.initiativeId}`)
      .set("x-workspace-id", fx.b.workspaceId);

    expect(res.status).toBe(404);
  });

  it("sends the update notification when the caller is a member of the initiative's own workspace", async () => {
    authState.userId = fx.userId;

    const res = await request(app)
      .post(`/api/notifications/request-initiative-update/${fx.a.initiativeId}`)
      .set("x-workspace-id", fx.a.workspaceId);

    expect(res.status).toBe(200);

    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.relatedEntityId, fx.a.initiativeId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(fx.userId); // fx.a's initiative owner is the shared SYS user
    expect(rows[0]?.workspaceId).toBe(fx.a.workspaceId);
  });

  it("escapes the initiative title and description in the owner email HTML (H8 stored XSS)", async () => {
    authState.userId = fx.userId;
    vi.mocked(sendEmail).mockClear();
    await db
      .update(initiatives)
      .set({
        title: `<img src=x onerror="alert(1)"> Launch`,
        description: `<script>alert(2)</script> & more`,
      })
      .where(eq(initiatives.id, fx.a.initiativeId));

    const res = await request(app)
      .post(`/api/notifications/request-initiative-update/${fx.a.initiativeId}`)
      .set("x-workspace-id", fx.a.workspaceId);

    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const html = String(vi.mocked(sendEmail).mock.calls[0]?.[2] ?? "");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; Launch");
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt; &amp; more");
  });
});

describe("the reads answer the { success, data } envelope", () => {
  it("GET / wraps the list, the unread count and hasMore in data", async () => {
    authState.userId = fx.userId;

    const res = await request(app).get("/api/notifications");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { notifications: expect.any(Array), unreadCount: expect.any(Number), hasMore: expect.any(Boolean) },
    });
  });

  it("GET /preferences/all wraps the per-type preferences in data", async () => {
    authState.userId = fx.userId;

    const res = await request(app).get("/api/notifications/preferences/all");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { preferences: expect.any(Array) } });
  });
});
