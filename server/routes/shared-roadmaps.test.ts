/**
 * POST /api/shared-roadmaps/read, against the real DB: no sign in, the token in
 * the body is the whole of the caller's right to read, and every token that
 * opens nothing gets the same answer.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomBytes } from "crypto";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { roadmaps } from "@shared/schema";
import { turnOffRoadmapShare, turnOnRoadmapShare } from "../lib/roadmaps/shares";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

const NOT_FOUND = { success: false, error: "This link does not open a roadmap" };
let fx: TwoWorkspaceFixture;
let app: express.Express;
let roadmapId: string;

const read = (body: unknown) => request(app).post("/api/shared-roadmaps/read").send(body as object);

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  [{ id: roadmapId }] = await db
    .insert(roadmaps)
    .values({ workspaceId: fx.a.workspaceId, name: "Shared one" })
    .returning({ id: roadmaps.id });
  app = express();
  app.use(express.json());
  app.use("/api/shared-roadmaps", (await import("./shared-roadmaps")).default);
});

afterAll(async () => {
  await fx?.cleanup();
});

describe("POST /api/shared-roadmaps/read", () => {
  it("answers 404 with one body for an unknown, a turned-off and a 10-char token", async () => {
    const { token: off } = await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    await turnOffRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    for (const token of [randomBytes(32).toString("base64url"), off, "0123456789"]) {
      const res = await read({ token });
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    }
  });

  it("answers 200 for a good token, never cached or indexed", async () => {
    const { token } = await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    const res = await read({ token });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({ status: "ok", name: "Shared one", viewType: "timeline" });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });

  it("a GET with the token in the query answers 404", async () => {
    const { token } = await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    const res = await request(app).get(`/api/shared-roadmaps/read?token=${token}`);
    expect(res.status).toBe(404);
  });

  it("the body parser's 400 and 413 answers are never cached or indexed (server/index.ts order)", async () => {
    const { sharedRoadmapHeaders } = await import("./shared-roadmaps");
    const outer = express();
    outer.use("/api/shared-roadmaps", sharedRoadmapHeaders);
    outer.use(express.json());
    outer.use("/api/shared-roadmaps", (await import("./shared-roadmaps")).default);
    const post = (body: string) => request(outer).post("/api/shared-roadmaps/read").set("content-type", "application/json").send(body);
    for (const [body, status] of [["{not json", 400], [JSON.stringify({ token: "x".repeat(200_000) }), 413]] as const) {
      const res = await post(body);
      expect(res.status).toBe(status);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    }
  });

  // Last: it spends this file's share of the limiter (60 per 15 minutes).
  it("answers 429 past the limit, also never cached or indexed", async () => {
    let res = await read({ token: "short" });
    for (let i = 0; i < 70 && res.status !== 429; i++) res = await read({ token: "short" });
    expect(res.status).toBe(429);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });
});
