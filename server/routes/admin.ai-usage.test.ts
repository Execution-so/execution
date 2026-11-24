// Real-DB test. workspace_ai_usage holds one row per workspace per month, and
// the stats and reset routes both treated it as one row per workspace: stats
// read whichever month the database gave first, and reset moved every row to
// this month, which the one-row-per-month rule refuses.
//
// The first mock sends the db stub back to Postgres, so the route and
// storage.ts reach the real database (see the alias note in vitest.config.ts).
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const auth = vi.hoisted(() => ({ userId: "", workspaceId: "" }));
vi.mock("../middleware/auth", () => {
  const pass = (req: any, _res: any, next: any) => {
    req.user = { id: auth.userId };
    req.workspaceId = auth.workspaceId;
    req.workspaceRole = "owner";
    next();
  };
  return { requireAuth: pass, requireWorkspace: pass, requireOwner: pass, requireAdmin: pass };
});

import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";
import { asc, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { users, workspaces, workspaceAiUsage } from "@shared/schema";
import { utcMonthKey } from "../lib/utc-month";
import adminRouter from "./admin";

const app = express().use(express.json()).use("/api/admin", adminRouter);

const now = new Date();
const thisMonth = utcMonthKey(now);
const lastMonth = utcMonthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));

beforeAll(async () => {
  auth.userId = randomUUID();
  auth.workspaceId = randomUUID();
  await db.insert(users).values({ id: auth.userId, email: `ai-usage-${auth.userId}@test.local`, fullName: "Owner", passwordHash: "x" });
  await db.insert(workspaces).values({ id: auth.workspaceId, name: "ai usage", slug: `ws-${auth.workspaceId.slice(0, 8)}` });
  // Last month first: an unfiltered read finds it before this month's row.
  await db.insert(workspaceAiUsage).values({
    workspaceId: auth.workspaceId, month: lastMonth, haikuTokensUsed: 111, sonnetTokensUsed: 222, totalWeightedTokens: 1221,
  });
  await db.insert(workspaceAiUsage).values({
    workspaceId: auth.workspaceId, month: thisMonth, haikuTokensUsed: 5, sonnetTokensUsed: 7, totalWeightedTokens: 40,
  });
});

afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, auth.workspaceId));
  await db.delete(users).where(eq(users.id, auth.userId));
});

describe("workspace AI usage, one row per month", () => {
  // fails_when=Settings, AI usage shows another month's tokens as this month's
  it("stats reports this month's usage", async () => {
    const res = await request(app).get(`/api/admin/workspace/${auth.workspaceId}/stats`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.aiUsage).toMatchObject({ haikuTokensUsed: 5, sonnetTokensUsed: 7, totalWeightedTokens: 40 });
  });

  // fails_when=Reset Usage answers 500 for any workspace with two months of usage
  it("reset clears this month and leaves earlier months alone", async () => {
    const res = await request(app).post(`/api/admin/workspace/${auth.workspaceId}/reset-ai-usage`);
    expect(res.status).toBe(200);
    const rows = await db
      .select({ month: workspaceAiUsage.month, weighted: workspaceAiUsage.totalWeightedTokens })
      .from(workspaceAiUsage)
      .where(eq(workspaceAiUsage.workspaceId, auth.workspaceId))
      .orderBy(asc(workspaceAiUsage.month));
    expect(rows).toEqual([
      { month: lastMonth, weighted: 1221 },
      { month: thisMonth, weighted: 0 },
    ]);
  });
});
