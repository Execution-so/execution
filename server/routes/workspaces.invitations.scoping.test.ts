/**
 * Real-DB route tests for what an invitation may do.
 *
 *  1. An invitation's team assignments were stored and applied unchecked, so
 *     an admin of workspace A could put the invitee on workspace B's team, at
 *     any team role. The invite route now answers 404 for a team that is not
 *     its workspace's, and both accept routes drop such a team from a row that
 *     was stored before that check existed.
 *  2. POST /invitations/:token/join answered a link for an address that
 *     already had an account with a session for that account. A server with
 *     no email hands the link to the inviter, so the inviter could sign in as
 *     whoever they invited. It now answers 409 and issues nothing.
 *
 * Harness as in decisions.scoping.test.ts: REAL requireWorkspace and
 * requireAdmin against the real db, only requireAuth mocked to pick the caller.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

// server/lib/auth (imported by ./workspaces) reads JWT_SECRET at module load.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const authState = { userId: "", email: "" };

vi.mock("../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: authState.userId, email: authState.email, fullName: "Caller" };
      next();
    },
  };
});

// Nothing here may send mail. The switch is the "this server has no email" case.
const email = vi.hoisted(() => ({ configured: true }));
vi.mock("../lib/email", () => ({
  sendEmail: vi.fn(async () => null),
  isEmailConfigured: () => email.configured,
}));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import {
  refreshTokens,
  teams,
  userInvitations,
  userTeamRoles,
  users,
  workspaceMembers,
  workspaces,
} from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import workspacesRouter from "./workspaces";

let fx: TwoWorkspaceFixture;
let app: express.Express;
const createdEmails: string[] = [];

const SYS_EMAIL = () => `sys-${fx.userId}@test.local`;

/** A row as an earlier version of the server could have stored it. */
async function storedInvitation(to: string, teamAssignments: unknown[] | null) {
  const token = `tok-${randomUUID()}`;
  await db.insert(userInvitations).values({
    workspaceId: fx.a.workspaceId,
    email: to,
    role: "editor",
    invitedByUserId: fx.userId,
    invitationToken: token,
    teamAssignments: teamAssignments ? JSON.stringify(teamAssignments) : null,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  return token;
}

async function existingUser() {
  const id = randomUUID();
  const address = `existing-${id}@test.local`;
  await db.insert(users).values({ id, email: address, fullName: "Existing", passwordHash: "x", status: "active" });
  createdEmails.push(address);
  return { id, email: address };
}

const teamRowsOf = (userId: string) =>
  db.select({ teamId: userTeamRoles.teamId, role: userTeamRoles.role }).from(userTeamRoles).where(eq(userTeamRoles.userId, userId));
const membershipIn = async (workspaceId: string, userId: string) =>
  (
    await db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
  )[0];
const invitationsFor = (to: string) => db.select().from(userInvitations).where(eq(userInvitations.email, to));

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  // The fixture's member is an editor; inviting takes an admin. A is the caller's workspace.
  await db
    .update(workspaceMembers)
    .set({ role: "admin" })
    .where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, fx.userId)));
  // A default team, so "no team of your own was named" has somewhere to land.
  await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));

  app = express();
  app.use(express.json());
  app.use("/api/workspaces", workspacesRouter);
}, 30_000);

afterAll(async () => {
  // Workspace delete cascades to the invitations, memberships and team rows.
  await fx.cleanup();
  if (createdEmails.length) await db.delete(users).where(inArray(users.email, createdEmails));
});

describe("POST /:workspaceId/members/invite checks the teams it is given", () => {
  const invite = (body: object) => {
    authState.userId = fx.userId;
    authState.email = SYS_EMAIL();
    return request(app).post(`/api/workspaces/${fx.a.workspaceId}/members/invite`).send(body);
  };

  it("answers 404 for another workspace's team, the same as for a team that does not exist", async () => {
    const to = `invitee-${randomUUID()}@test.local`;

    const foreign = await invite({ email: to, teamAssignments: [{ teamId: fx.b.teamId, role: "lead" }] });
    const missing = await invite({ email: to, teamAssignments: [{ teamId: randomUUID(), role: "lead" }] });

    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
    expect(await invitationsFor(to)).toEqual([]);
  });

  it("answers 404 when one team of several is not the workspace's", async () => {
    const to = `invitee-${randomUUID()}@test.local`;

    const res = await invite({
      email: to,
      teamAssignments: [
        { teamId: fx.a.teamId, role: "editor" },
        { teamId: fx.b.teamId, role: "lead" },
      ],
    });

    expect(res.status).toBe(404);
    expect(await invitationsFor(to)).toEqual([]);
  });

  it("still invites to the workspace's own team", async () => {
    const to = `invitee-${randomUUID()}@test.local`;

    const res = await invite({ email: to, teamAssignments: [{ teamId: fx.a.teamId, role: "lead" }] });

    expect(res.status).toBe(201);
    const [row] = await invitationsFor(to);
    expect(JSON.parse(row.teamAssignments!)).toEqual([{ teamId: fx.a.teamId, role: "lead" }]);
  });
});

describe("POST /:workspaceId/members/invite at the admin role is for the owner only", () => {
  const invite = (body: object) => {
    authState.userId = fx.userId;
    authState.email = SYS_EMAIL();
    return request(app).post(`/api/workspaces/${fx.a.workspaceId}/members/invite`).send(body);
  };
  const setCallerRole = (role: "owner" | "admin") =>
    db
      .update(workspaceMembers)
      .set({ role })
      .where(and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, fx.userId)));

  it("answers 403 to an admin and stores nothing", async () => {
    const to = `invitee-${randomUUID()}@test.local`;

    const res = await invite({ email: to, role: "admin" });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ success: false, error: "Only owner can invite an admin" });
    expect(await invitationsFor(to)).toEqual([]);
  });

  it("still lets an admin invite an editor", async () => {
    const to = `invitee-${randomUUID()}@test.local`;

    const res = await invite({ email: to, role: "editor" });

    expect(res.status).toBe(201);
    expect((await invitationsFor(to))[0].role).toBe("editor");
  });

  it("lets the owner invite an admin", async () => {
    const to = `invitee-${randomUUID()}@test.local`;
    await setCallerRole("owner");
    try {
      const res = await invite({ email: to, role: "admin" });

      expect(res.status).toBe(201);
      expect((await invitationsFor(to))[0].role).toBe("admin");
    } finally {
      await setCallerRole("admin");
    }
  });
});

describe("accepting an invitation applies only its own workspace's teams", () => {
  it("POST /invitations/:token/accept drops a stored team from another workspace", async () => {
    const invitee = await existingUser();
    const token = await storedInvitation(invitee.email, [
      { teamId: fx.b.teamId, role: "lead" },
      { teamId: fx.a.teamId, role: "viewer" },
    ]);
    authState.userId = invitee.id;
    authState.email = invitee.email;

    const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);

    expect(res.status).toBe(200);
    expect(await teamRowsOf(invitee.id)).toEqual([{ teamId: fx.a.teamId, role: "viewer" }]);
    expect((await membershipIn(fx.a.workspaceId, invitee.id))?.role).toBe("editor");
    expect(await membershipIn(fx.b.workspaceId, invitee.id)).toBeUndefined();
  });

  it("POST /invitations/:token/accept falls back to the default team when every stored team was foreign", async () => {
    const invitee = await existingUser();
    const token = await storedInvitation(invitee.email, [{ teamId: fx.b.teamId, role: "lead" }]);
    authState.userId = invitee.id;
    authState.email = invitee.email;

    const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);

    expect(res.status).toBe(200);
    expect(await teamRowsOf(invitee.id)).toEqual([{ teamId: fx.a.teamId, role: "editor" }]);
  });

  it("POST /invitations/:token/join drops a stored team from another workspace", async () => {
    const to = `joiner-${randomUUID()}@test.local`;
    createdEmails.push(to);
    const token = await storedInvitation(to, [
      { teamId: fx.b.teamId, role: "lead" },
      { teamId: fx.a.teamId, role: "editor" },
    ]);

    const res = await request(app)
      .post(`/api/workspaces/invitations/${token}/join`)
      .send({ fullName: "New Person", password: "a-long-password" });

    expect(res.status).toBe(200);
    expect(res.body.data.invitedWorkspaceId).toBe(fx.a.workspaceId);
    expect(await teamRowsOf(res.body.data.user.id)).toEqual([{ teamId: fx.a.teamId, role: "editor" }]);
  });
});

describe("POST /invitations/:token/join never signs in to an account that already exists", () => {
  it("answers 409 with no session, no membership, and leaves the invitation pending", async () => {
    const victim = await existingUser();
    const token = await storedInvitation(victim.email, null);

    const res = await request(app)
      .post(`/api/workspaces/invitations/${token}/join`)
      .send({ fullName: "Not The Owner", password: "a-long-password", jobTitle: "Intruder" });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("account_exists");
    expect(res.body.data?.accessToken).toBeUndefined();
    expect(res.body.data?.refreshToken).toBeUndefined();
    expect(res.body.data?.user).toBeUndefined();
    expect(await db.select().from(refreshTokens).where(eq(refreshTokens.userId, victim.id))).toEqual([]);
    expect(await membershipIn(fx.a.workspaceId, victim.id)).toBeUndefined();
    const [row] = await db.select().from(users).where(eq(users.id, victim.id));
    expect(row).toMatchObject({ fullName: "Existing", passwordHash: "x", jobTitle: null });
    expect((await invitationsFor(victim.email))[0].acceptedAt).toBeNull();
  });

  it("is the same on a server with no email, where the inviter is the one holding the link", async () => {
    email.configured = false;
    try {
      const victim = await existingUser();
      authState.userId = fx.userId;
      authState.email = SYS_EMAIL();
      const invited = await request(app)
        .post(`/api/workspaces/${fx.a.workspaceId}/members/invite`)
        .send({ email: victim.email });
      // The link is handed to the admin by design on such a server.
      const token = (invited.body.data.invitation.acceptUrl as string).split("/invitations/")[1];

      const res = await request(app)
        .post(`/api/workspaces/invitations/${token}/join`)
        .send({ fullName: "The Inviter", password: "a-long-password" });

      expect(res.status).toBe(409);
      expect(res.body.data?.accessToken).toBeUndefined();
      expect(await db.select().from(refreshTokens).where(eq(refreshTokens.userId, victim.id))).toEqual([]);
    } finally {
      email.configured = true;
    }
  });

  it("the page is told the address has an account, so it can ask for a sign in", async () => {
    const victim = await existingUser();
    const token = await storedInvitation(victim.email, null);

    const res = await request(app).get(`/api/workspaces/invitations/${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ email: victim.email, hasAccount: true });
  });

  it("the account's owner, signed in, still accepts", async () => {
    const invitee = await existingUser();
    const token = await storedInvitation(invitee.email, null);
    authState.userId = invitee.id;
    authState.email = invitee.email;

    const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);

    expect(res.status).toBe(200);
    expect((await membershipIn(fx.a.workspaceId, invitee.id))?.role).toBe("editor");
  });

  it("a member accepting another invitation gets 409 and keeps their role, teams and the pending invitation", async () => {
    const invitee = await existingUser();
    await db.insert(workspaceMembers).values({ workspaceId: fx.a.workspaceId, userId: invitee.id, role: "viewer" });
    const token = await storedInvitation(invitee.email, [{ teamId: fx.a.teamId, role: "lead" }]);
    authState.userId = invitee.id;
    authState.email = invitee.email;

    const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("already_member");
    expect((await membershipIn(fx.a.workspaceId, invitee.id))?.role).toBe("viewer");
    expect(await teamRowsOf(invitee.id)).toEqual([]);
    expect((await invitationsFor(invitee.email))[0].acceptedAt).toBeNull();
  });

  it("someone else, signed in, cannot accept an invitation sent to another address", async () => {
    const invitee = await existingUser();
    const other = await existingUser();
    const token = await storedInvitation(invitee.email, null);
    authState.userId = other.id;
    authState.email = other.email;

    const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);

    expect(res.status).toBe(403);
    expect(await membershipIn(fx.a.workspaceId, other.id)).toBeUndefined();
  });

  it("a new address still gets an account and a session in one step", async () => {
    const to = `fresh-${randomUUID()}@test.local`;
    createdEmails.push(to);
    const token = await storedInvitation(to, null);

    const res = await request(app)
      .post(`/api/workspaces/invitations/${token}/join`)
      .send({ fullName: "Fresh Person", password: "a-long-password" });

    expect(res.status).toBe(200);
    expect(typeof res.body.data.accessToken).toBe("string");
    expect(res.body.data.user.email).toBe(to);
    expect((await membershipIn(fx.a.workspaceId, res.body.data.user.id))?.role).toBe("editor");
  });
});

// protects=a locked workspace (trial ended unpaid) takes no new members, by either link route (D7);
// fails_when=accept or join adds a member, or join creates the account, before the lock is read.
describe("invitations into a locked workspace", () => {
  const lockA = (on: boolean) =>
    db
      .update(workspaces)
      .set(on ? { trialEndsAt: new Date(Date.now() - 86_400_000), trialConverted: false } : { trialEndsAt: null, trialConverted: true })
      .where(eq(workspaces.id, fx.a.workspaceId));

  it("join answers 402, creates no account and leaves the invitation pending", async () => {
    const to = `locked-${randomUUID()}@test.local`;
    createdEmails.push(to);
    const token = await storedInvitation(to, null);
    await lockA(true);
    try {
      const res = await request(app)
        .post(`/api/workspaces/invitations/${token}/join`)
        .send({ fullName: "Locked Person", password: "a-long-password" });
      expect(res.status).toBe(402);
      expect(res.body.code).toBe("TRIAL_ENDED");
      expect(await db.select().from(users).where(eq(users.email, to))).toHaveLength(0);
      expect((await invitationsFor(to))[0].acceptedAt).toBeNull();
    } finally {
      await lockA(false);
    }
  });

  it("accept answers 402 and adds no membership", async () => {
    const someone = await existingUser();
    const token = await storedInvitation(someone.email, null);
    authState.userId = someone.id;
    authState.email = someone.email;
    await lockA(true);
    try {
      const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);
      expect(res.status).toBe(402);
      expect(await membershipIn(fx.a.workspaceId, someone.id)).toBeUndefined();
    } finally {
      await lockA(false);
    }
  });

  // fails_when=the lock is read before the address check, so a forwarded link tells a stranger the workspace is locked.
  it("accept by someone the invitation was not sent to answers 403, never the lock", async () => {
    const invitee = await existingUser();
    const other = await existingUser();
    const token = await storedInvitation(invitee.email, null);
    authState.userId = other.id;
    authState.email = other.email;
    await lockA(true);
    try {
      expect((await request(app).post(`/api/workspaces/invitations/${token}/accept`)).status).toBe(403);
    } finally {
      await lockA(false);
    }
  });
});

// The pending list carries invitees' addresses. Any member used to read it.
describe("GET /:workspaceId/invitations is for owners and admins", () => {
  const list = (userId: string) => {
    authState.userId = userId;
    return request(app).get(`/api/workspaces/${fx.a.workspaceId}/invitations`);
  };

  it.each([
    ["a viewer", "viewer"],
    ["an editor", "editor"],
  ] as const)("refuses %s and names no address", async (_who, role) => {
    const member = await existingUser();
    await db.insert(workspaceMembers).values({ workspaceId: fx.a.workspaceId, userId: member.id, role });
    const to = `pending-${randomUUID()}@test.local`;
    await storedInvitation(to, null);

    const res = await list(member.id);

    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(to);
  });

  it("lets an admin read the pending addresses", async () => {
    const to = `pending-${randomUUID()}@test.local`;
    await storedInvitation(to, null);

    const res = await list(fx.userId);

    expect(res.status).toBe(200);
    expect(res.body.data.invitations.map((i: { email: string }) => i.email)).toContain(to);
  });
});
