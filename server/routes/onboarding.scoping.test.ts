/**
 * Real-DB: /api/onboarding/draft/commit and /draft/discard answered 403
 * "Workspace mismatch" when the body named a workspace other than the one the
 * request was authorised for. A row of another workspace must be
 * indistinguishable from a missing one (CLAUDE.md pitfalls 4 and 23): both now
 * answer the missing plan's 404, and the other workspace's draft is untouched.
 *
 * Harness as in decisions.scoping.test.ts: REAL requireWorkspace and
 * requireEditor against the real db (the workspace comes from the
 * x-workspace-id header here), only requireAuth mocked.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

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
import { plans, workspaces } from "@shared/schema";
import { eq } from "drizzle-orm";
import onboardingRouter from "./onboarding";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  // The fixture's member is an editor of both workspaces.
  fx = await seedTwoWorkspaces();
  app = express();
  app.use(express.json());
  app.use("/api/onboarding", onboardingRouter);
}, 90_000);

afterAll(async () => {
  await fx.cleanup();
});

const victimPlan = async () => (await db.select().from(plans).where(eq(plans.id, fx.a.planId)))[0];
const victimWorkspace = async () => (await db.select().from(workspaces).where(eq(workspaces.id, fx.a.workspaceId)))[0];

// Authorised for B, aimed at A's draft through the body.
const send = (path: string, body: object) => {
  authState.userId = fx.userId;
  return request(app).post(`/api/onboarding${path}`).set("x-workspace-id", fx.b.workspaceId).send(body);
};

describe.each(["/draft/commit", "/draft/discard"])("POST %s", (path) => {
  it("answers another workspace's draft exactly as a missing plan, and leaves it alone", async () => {
    expect((await victimPlan()).status).toBe("draft");

    const foreign = await send(path, { workspaceId: fx.a.workspaceId, planId: fx.a.planId });
    const missing = await send(path, { workspaceId: fx.b.workspaceId, planId: randomUUID() });

    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
    expect((await victimPlan())?.status).toBe("draft");
    expect((await victimWorkspace()).onboardingCompleted).toBe(false);
  });
});
