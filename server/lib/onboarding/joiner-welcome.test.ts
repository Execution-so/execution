/**
 * The joiner's welcome card (spec joiner-onboarding 4.1), against the real DB
 * and through the routes: someone joins by a goal owner invite, then reads
 * GET /api/workspaces/:id/me/welcome. REAL requireWorkspace, so the caller's
 * role and join date come from workspace_members; only requireAuth is stubbed.
 *
 * Contract: the card names the caller's teams and the Key Results they own in
 * THIS workspace, never another's; an owner, a member with no join date and
 * one who joined over 14 days ago get { show: false }.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

// server/lib/auth validates JWT_SECRET when it loads.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

const authState = { userId: "" };
vi.mock("../../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: authState.userId };
      next();
    },
  };
});

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { db } from "../../db";
import { keyResults, teams, userInvitations, userTeamRoles, users, workspaceMembers } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import workspacesRouter from "../../routes/workspaces";
import { getJoinerWelcome } from "./joiner-welcome";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

const DAY = 24 * 60 * 60 * 1000;
let fx: TwoWorkspaceFixture;
let app: express.Express;
let leaderId: string;
const ownerId = randomUUID();
const run = randomUUID().slice(0, 8);

const welcome = (workspaceId: string, userId: string) => {
  authState.userId = userId;
  return request(app).get(`/api/workspaces/${workspaceId}/me/welcome`);
};

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  // A's team is its default one, so joining lands the leader on it.
  await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));
  // A different name in B, so a leak of B's team would show.
  await db.update(teams).set({ name: "Other" }).where(eq(teams.id, fx.b.teamId));
  // A second Key Result in A that the invite does not name: it stays someone else's.
  await db.insert(keyResults).values({ id: randomUUID(), objectiveId: fx.a.objectiveId, title: "Not handed over", ownerId: fx.userId });

  app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);

  // A goal owner invite to A, naming A's Key Result, sent by the fixture's member.
  const token = `tok-${randomUUID()}`;
  await db.insert(userInvitations).values({
    workspaceId: fx.a.workspaceId,
    email: `leader-${run}@welcome.test.local`,
    role: "editor",
    invitedByUserId: fx.userId,
    invitationToken: token,
    ownedKeyResults: [{ keyResultId: fx.a.krId, ownerId: fx.userId }],
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const joined = await request(app)
    .post(`/api/workspaces/invitations/${token}/join`)
    .send({ fullName: "Lee Leader", password: "a-long-password" });
  expect(joined.status).toBe(200);
  leaderId = joined.body.data.user.id;

  // The same person in B too, owning B's Key Result and on B's team.
  await db.insert(workspaceMembers).values({ workspaceId: fx.b.workspaceId, userId: leaderId, role: "editor", joinedAt: new Date() });
  await db.update(keyResults).set({ ownerId: leaderId }).where(eq(keyResults.id, fx.b.krId));
  await db.insert(userTeamRoles).values({ userId: leaderId, teamId: fx.b.teamId, role: "editor" });

  // An owner of A who has a join date, so only the role can turn the card off.
  await db.insert(users).values({ id: ownerId, email: `owner-${run}@welcome.test.local`, fullName: "Olu Owner", passwordHash: "x" });
  await db.insert(workspaceMembers).values({ workspaceId: fx.a.workspaceId, userId: ownerId, role: "owner", joinedAt: new Date() });
}, 90_000);

afterAll(async () => {
  // The workspaces cascade to plans, Key Results, teams, members and invitations.
  await fx.cleanup();
  await db.delete(users).where(inArray(users.id, [leaderId, ownerId].filter(Boolean)));
});

describe("GET /api/workspaces/:workspaceId/me/welcome", () => {
  it("names the team and exactly the Key Results the invite handed over, with their plan", async () => {
    const res = await welcome(fx.a.workspaceId, leaderId);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({
      show: true,
      role: "editor",
      workspaceName: `ws-${fx.a.workspaceId.slice(0, 8)}`,
      invitedBy: "Sys",
      teams: ["Company"],
      keyResultCount: 1,
      keyResults: [{ id: fx.a.krId, title: "KR", planId: fx.a.planId, planName: "Plan", status: "not_started" }],
    });
  });

  it("never shows another workspace's Key Results or teams, and B's card is B's own", async () => {
    const inB = await welcome(fx.b.workspaceId, leaderId);
    expect(inB.body.data.teams).toEqual(["Other"]);
    expect(inB.body.data.keyResults.map((kr: { id: string }) => kr.id)).toEqual([fx.b.krId]);
    // With no inviter on B's row, nobody is named.
    expect(inB.body.data.invitedBy).toBeNull();
  });

  it("is { show: false } for an owner, even one with a join date", async () => {
    expect((await welcome(fx.a.workspaceId, ownerId)).body.data).toEqual({ show: false });
  });

  it("is { show: false } for a member with no join date", async () => {
    const [row] = await db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, fx.userId)));
    expect(row.joinedAt).toBeNull();
    expect((await welcome(fx.a.workspaceId, fx.userId)).body.data).toEqual({ show: false });
  });

  it("answers 403 to someone who is not a member", async () => {
    expect((await welcome(fx.a.workspaceId, fx.outsiderUserId)).status).toBe(403);
  });
});

describe("getJoinerWelcome, the 14 day window (clock passed in)", () => {
  it("shows up to 14 days after joining, and not a minute past", async () => {
    const [row] = await db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, leaderId)));
    const joinedAt = row.joinedAt!.getTime();
    expect((await getJoinerWelcome(fx.a.workspaceId, leaderId, new Date(joinedAt + 14 * DAY - 60_000))).show).toBe(true);
    expect(await getJoinerWelcome(fx.a.workspaceId, leaderId, new Date(joinedAt + 14 * DAY + 60_000))).toEqual({ show: false });
    expect(await getJoinerWelcome(fx.a.workspaceId, leaderId, new Date(joinedAt + 15 * DAY))).toEqual({ show: false });
  });
});
