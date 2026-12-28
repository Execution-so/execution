/**
 * A workspace row reached every member's browser whole, viewers included:
 * the encrypted BYOK key, the model policy and the Stripe customer id with it
 * (GET /api/workspaces, which /api/auth/me shares through getUserWorkspaces,
 * GET and PATCH /:workspaceId). They now stay on the server (clientWorkspace).
 *
 * Harness as in workspaces.invitations.scoping.test.ts: real requireWorkspace
 * and requireAdmin against the real db, only requireAuth mocked.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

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
      req.user = { id: authState.userId, email: "caller@test.local", fullName: "Caller" };
      next();
    },
  };
});

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { workspaceMembers, workspaces } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import workspacesRouter from "./workspaces";

const SECRETS = ["ciphertext-of-a-byok-key", "cus_test_123", "https://models.internal.example", "sub_test_456"];

let fx: TwoWorkspaceFixture;
let app: express.Express;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  authState.userId = fx.userId;
  await db
    .update(workspaces)
    .set({
      modelApiKeyEncrypted: SECRETS[0],
      stripeCustomerId: SECRETS[1],
      stripeSubscriptionId: SECRETS[3],
      stripeSubscriptionStatus: "active",
      modelPolicy: { provider: "openai_compatible", baseUrl: SECRETS[2] },
    })
    .where(eq(workspaces.id, fx.a.workspaceId));
  // PATCH takes an admin; the fixture's member is an editor.
  await db
    .update(workspaceMembers)
    .set({ role: "admin" })
    .where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, fx.userId)));
  app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

function expectNoSecrets(body: unknown) {
  const text = JSON.stringify(body);
  for (const s of SECRETS) expect(text).not.toContain(s);
  for (const key of ["modelApiKeyEncrypted", "modelPolicy", "stripeCustomerId", "stripeSubscriptionId"]) expect(text).not.toContain(key);
}

describe("workspace rows sent to the browser", () => {
  it("GET /api/workspaces (and /api/auth/me, which shares its reader) leaves the secrets out", async () => {
    const res = await request(app).get("/api/workspaces");
    expect(res.status).toBe(200);
    expect(res.body.data.workspaces.map((w: { id: string }) => w.id)).toContain(fx.a.workspaceId);
    expectNoSecrets(res.body);
  });

  it("GET /:workspaceId leaves them out", async () => {
    const res = await request(app).get(`/api/workspaces/${fx.a.workspaceId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.workspace.id).toBe(fx.a.workspaceId);
    expectNoSecrets(res.body);
  });

  it("PATCH /:workspaceId leaves them out of its answer", async () => {
    const res = await request(app).patch(`/api/workspaces/${fx.a.workspaceId}`).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.data.workspace.name).toBe("Renamed");
    expectNoSecrets(res.body);
  });
});
