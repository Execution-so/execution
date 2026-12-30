/**
 * Address trust (joiner onboarding spec 4.3): `users.emailVerified` has to mean
 * "this person reads this inbox", because domain join requests trust it.
 *
 * - Google and GitHub create or link an account only by an address the
 *   provider says it verified.
 * - Linking onto an account nobody confirmed confirms it, clears its password
 *   and ends its sessions: whoever registered the address first with a
 *   password keeps nothing once the inbox's owner signs in.
 * - A password reset ends the account's sessions.
 * - Every sign up puts its owner in the Company team as lead.
 *
 * Real database: the account rows, refresh tokens and team roles are the
 * point. Google and GitHub are a stubbed fetch that refuses any other address,
 * so nothing leaves the machine. The DB stub alias (vitest.config.ts) is
 * remapped to the real db as the first mock.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

const saved = vi.hoisted(() => {
  const before = {
    selfHosted: process.env.SELF_HOSTED,
    openSignup: process.env.OPEN_SIGNUP,
    code: process.env.SIGNUP_INVITATION_CODE,
  };
  // Cloud: the invitation code is the sign up gate (self host would close
  // sign up after the first account in this database).
  delete process.env.SELF_HOSTED;
  delete process.env.OPEN_SIGNUP;
  process.env.SIGNUP_INVITATION_CODE = "address-trust-code";
  return before;
});

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

// The limiters would count every request in this file against one address.
vi.mock("../middleware/rate-limit", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { loginLimiter: pass, loginEmailLimiter: pass, signupLimiter: pass, passwordResetLimiter: pass, passwordResetEmailLimiter: pass, tokenSubmitLimiter: pass };
});

import { db } from "../../server/db";
import { magicLinks, refreshTokens, sessions, teams, users, userTeamRoles, workspaceMembers, workspaces } from "@shared/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { generateAccessToken, hashPassword, hashRefreshToken } from "../lib/auth";
import { endUserSessions, softDeleteUser } from "../storage";
import authRouter from "./auth";
import githubAuthRouter from "./github-auth";
import googleAuthRouter from "./google-auth";

const PASSWORD = "squatters-password";
const emails: string[] = [];

function app(cookie: Record<string, unknown> = {}) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    // The state each callback expects, and the grant a valid invitation code
    // leaves on the session at the init route.
    (req as any).session = { githubOAuthState: "st", googleOAuthState: "st", invitationGranted: true, ...cookie };
    next();
  });
  server.use("/api/auth", authRouter);
  server.use("/api/auth", githubAuthRouter);
  server.use("/api/auth", googleAuthRouter);
  return server;
}

function newEmail() {
  const email = `trust-${randomUUID().slice(0, 8)}@example.test`;
  emails.push(email);
  return email;
}

function stubProviders(answers: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      if (!(String(url) in answers)) throw new Error(`no live call: ${url}`);
      return { ok: true, json: async () => answers[String(url)] };
    }),
  );
}

function google(email: string, verified: boolean) {
  stubProviders({
    "https://oauth2.googleapis.com/token": { access_token: "t" },
    "https://www.googleapis.com/oauth2/v2/userinfo": {
      id: `g-${randomUUID()}`,
      email,
      verified_email: verified,
      name: "Inbox Owner",
    },
  });
  return request(app()).get("/api/auth/google/callback?code=c&state=st");
}

function github(email: string, verified: boolean) {
  stubProviders({
    "https://github.com/login/oauth/access_token": { access_token: "t" },
    // The public profile address is no proof either.
    "https://api.github.com/user": { id: Math.floor(Math.random() * 1e12), login: "inboxowner", name: "Inbox Owner", email },
    "https://api.github.com/user/emails": [{ email, primary: true, verified }],
  });
  return request(app()).get("/api/auth/github/callback?code=c&state=st");
}

/** An account made with a password, with one live session: a refresh token and a cookie. */
async function passwordAccount(email: string, emailVerified: boolean) {
  const id = randomUUID();
  const oldSession = hashRefreshToken(`old-session-${id}`);
  await db.insert(users).values({
    id,
    email,
    fullName: "First Registrant",
    passwordHash: await hashPassword(PASSWORD),
    status: "active",
    emailVerified,
  });
  await db.insert(refreshTokens).values({ userId: id, token: oldSession, expiresAt: new Date(Date.now() + 86_400_000) });
  await db.insert(sessions).values({ sid: `trust-${id}`, sess: { userId: id, email }, expire: new Date(Date.now() + 86_400_000) });
  const [row] = await db.select().from(users).where(eq(users.id, id));
  return { id, oldSession, passwordHash: row.passwordHash };
}

const userByEmail = async (email: string) => (await db.select().from(users).where(eq(users.email, email)))[0];
const sessionsOf = async (userId: string) =>
  (await db.select({ token: refreshTokens.token }).from(refreshTokens).where(eq(refreshTokens.userId, userId))).map((r) => r.token);
/** Cookie sessions of the user (requireAuth falls back to them). */
const cookiesOf = async (userId: string) =>
  (await db.select({ sid: sessions.sid }).from(sessions).where(sql`${sessions.sess}->>'userId' = ${userId}`)).map((r) => r.sid);
const logIn = (email: string, password = PASSWORD) => request(app()).post("/api/auth/login").send({ email, password });
/** GET /me with an access token: 200 while the sign in it belongs to lives. */
const me = (accessToken: string) => request(app()).get("/api/auth/me").set("Authorization", `Bearer ${accessToken}`);
const refresh = (refreshToken: string) => request(app()).post("/api/auth/refresh").send({ refreshToken });

/** Every team role of the user, with the team and the user's workspace role there. */
function teamRoles(userId: string) {
  return db
    .select({
      team: teams.name,
      isDefault: teams.isDefault,
      role: userTeamRoles.role,
      isPrimaryTeam: userTeamRoles.isPrimaryTeam,
      workspaceRole: workspaceMembers.role,
    })
    .from(userTeamRoles)
    .innerJoin(teams, eq(teams.id, userTeamRoles.teamId))
    .innerJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, teams.workspaceId), eq(workspaceMembers.userId, userId)))
    .where(eq(userTeamRoles.userId, userId));
}
const LEAD_OF_COMPANY = [{ team: "Company", isDefault: true, role: "lead", isPrimaryTeam: true, workspaceRole: "owner" }];

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  const ids = (await db.select({ id: users.id }).from(users).where(inArray(users.email, emails))).map((r) => r.id);
  if (ids.length > 0) {
    const owned = await db
      .select({ id: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(inArray(workspaceMembers.userId, ids));
    if (owned.length > 0) await db.delete(workspaces).where(inArray(workspaces.id, owned.map((r) => r.id)));
    await db.delete(users).where(inArray(users.id, ids));
  }
  await db.delete(magicLinks).where(inArray(magicLinks.email, emails));
  await db.delete(sessions).where(like(sessions.sid, "trust-%"));
  for (const [key, value] of [
    ["SELF_HOSTED", saved.selfHosted],
    ["OPEN_SIGNUP", saved.openSignup],
    ["SIGNUP_INVITATION_CODE", saved.code],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe.each([
  ["Google", google, "oauth_failed"],
  ["GitHub", github, "no_email"],
] as const)("%s sign in", (_provider, signIn, refusal) => {
  // fails_when=an address the provider never verified gets an account
  it("an unverified address creates no account", async () => {
    const email = newEmail();
    const res = await signIn(email, false);

    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(new RegExp(`/login\\?error=${refusal}$`));
    expect(await userByEmail(email)).toBeUndefined();
  });

  // fails_when=an unverified provider address takes over the account that
  // holds it
  it("an unverified address links nothing", async () => {
    const email = newEmail();
    const account = await passwordAccount(email, false);
    const res = await signIn(email, false);

    expect(res.headers.location).toMatch(new RegExp(`/login\\?error=${refusal}$`));
    const row = await userByEmail(email);
    expect(row).toMatchObject({ googleId: null, githubId: null, emailVerified: false, passwordHash: account.passwordHash });
    expect(await sessionsOf(account.id)).toEqual([account.oldSession]);
  });

  // fails_when=a provider sign up stores an unconfirmed address as confirmed,
  // or leaves its owner out of the Company team
  it("a verified address creates a confirmed account, lead of its Company team", async () => {
    const email = newEmail();
    const res = await signIn(email, true);

    expect(res.headers.location).toMatch(/\/auth\/(google|github)\/callback#.*isNew=true/);
    const row = await userByEmail(email);
    expect(row.emailVerified).toBe(true);
    expect(await teamRoles(row.id)).toEqual(LEAD_OF_COMPANY);
  });

  // fails_when=whoever registered someone else's address with a password keeps
  // that password or a session after the inbox's owner signs in
  it("linking onto an unconfirmed password account confirms it, clears its password and ends its sessions", async () => {
    const email = newEmail();
    const account = await passwordAccount(email, false);
    const squatter = (await logIn(email)).body.data;
    expect((await me(squatter.accessToken)).status).toBe(200);
    const res = await signIn(email, true);

    const landing = new URL(res.headers.location);
    expect(landing.pathname).toMatch(/^\/auth\/(google|github)\/callback$/);
    // fails_when=the tokens travel in the query string, where access logs keep them
    expect(landing.search).toBe("");
    const handoff = new URLSearchParams(landing.hash.slice(1));
    expect(handoff.get("isNew")).toBe("false");
    const row = await userByEmail(email);
    expect(row.id).toBe(account.id);
    expect(row.googleId ?? row.githubId).not.toBeNull();
    expect(row.emailVerified).toBe(true);
    expect(row.passwordHash).toBeNull();
    // Only the session this sign in just opened.
    expect(await sessionsOf(account.id)).toEqual([hashRefreshToken(handoff.get("refresh")!)]);
    expect(await cookiesOf(account.id)).toEqual([]);
    expect((await logIn(email)).status).toBe(401);
    // fails_when=the squatter's access token lives out its 7 days, or the
    // owner's new one is refused with it
    expect((await me(squatter.accessToken)).status).toBe(401);
    expect((await refresh(squatter.refreshToken)).status).toBe(401);
    expect((await me(handoff.get("token")!)).status).toBe(200);
  });

  // fails_when=signing in with a provider wipes the password or sessions of an
  // account whose address was already confirmed
  it("linking onto a confirmed account keeps its password and sessions", async () => {
    const email = newEmail();
    const account = await passwordAccount(email, true);
    const res = await signIn(email, true);

    expect(new URLSearchParams(new URL(res.headers.location).hash.slice(1)).get("isNew")).toBe("false");
    const row = await userByEmail(email);
    expect(row.googleId ?? row.githubId).not.toBeNull();
    expect(row).toMatchObject({ id: account.id, emailVerified: true, passwordHash: account.passwordHash });
    expect(await sessionsOf(account.id)).toContain(account.oldSession);
    expect(await cookiesOf(account.id)).toEqual([`trust-${account.id}`]);
    expect((await logIn(email)).status).toBe(200);
  });

  // fails_when=a provider sign in brings back an account an admin suspended or
  // deleted (password login refuses those)
  it("a suspended account gets no tokens and stays suspended", async () => {
    const email = newEmail();
    const account = await passwordAccount(email, true);
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, account.id));
    const res = await signIn(email, true);

    expect(res.status).toBe(302);
    expect(new URL(res.headers.location).pathname).toBe("/login");
    expect((await userByEmail(email)).status).toBe("suspended");
    expect(await sessionsOf(account.id)).toEqual([account.oldSession]);
  });
});

describe("GitHub picks the address", () => {
  // fails_when=GitHub sign in falls back to an address GitHub did not verify
  // while a verified one exists, or takes a verified one over the primary
  it("takes the verified primary, then any verified one, never an unverified one", async () => {
    const [primary, other, unverified] = [newEmail(), newEmail(), newEmail()];
    stubProviders({
      "https://github.com/login/oauth/access_token": { access_token: "t" },
      "https://api.github.com/user": { id: Math.floor(Math.random() * 1e12), login: "picker", email: unverified },
      "https://api.github.com/user/emails": [
        { email: unverified, primary: false, verified: false },
        { email: other, primary: false, verified: true },
        { email: primary, primary: true, verified: true },
      ],
    });
    await request(app()).get("/api/auth/github/callback?code=c&state=st");
    expect(await userByEmail(primary)).toBeDefined();

    stubProviders({
      "https://github.com/login/oauth/access_token": { access_token: "t" },
      "https://api.github.com/user": { id: Math.floor(Math.random() * 1e12), login: "picker2", email: unverified },
      "https://api.github.com/user/emails": [
        { email: unverified, primary: true, verified: false },
        { email: other, primary: false, verified: true },
      ],
    });
    await request(app()).get("/api/auth/github/callback?code=c&state=st");
    expect(await userByEmail(other)).toBeDefined();
    expect(await userByEmail(unverified)).toBeUndefined();
  });
});

describe("email sign up", () => {
  // fails_when=the owner of a new workspace is not in its Company team
  it("makes its owner lead of the Company team", async () => {
    const email = newEmail();
    const res = await request(app())
      .post("/api/auth/signup")
      .send({ email, password: "a-long-password", fullName: "Form Person", invitationCode: "address-trust-code" });

    expect(res.status).toBe(201);
    // fails_when=the app gets the bare workspace row: no role sends the owner
    // past the onboarding interview, no features fires calls the tier refuses
    expect(res.body.data.workspace).toMatchObject({ role: "owner", features: expect.any(Object) });
    const row = await userByEmail(email);
    expect(row.emailVerified).toBe(false);
    expect(await teamRoles(row.id)).toEqual(LEAD_OF_COMPANY);
  });
});

describe("password reset", () => {
  // fails_when=a reset leaves the sessions the old password opened alive
  it("ends the account's sessions, and only that account's", async () => {
    const email = newEmail();
    const account = await passwordAccount(email, true);
    const bystander = await passwordAccount(newEmail(), true);
    const before = (await logIn(email)).body.data;
    const token = `reset-${randomUUID()}`;
    await db.insert(magicLinks).values({ email, token, purpose: "password_reset", expiresAt: new Date(Date.now() + 3_600_000) });

    const res = await request(app()).post("/api/auth/reset-password").send({ token, newPassword: "a-brand-new-password" });

    expect(res.status).toBe(200);
    expect(await sessionsOf(account.id)).toEqual([]);
    expect((await me(before.accessToken)).status).toBe(401);
    expect(await cookiesOf(account.id)).toEqual([]);
    expect(await sessionsOf(bystander.id)).toEqual([bystander.oldSession]);
    expect(await cookiesOf(bystander.id)).toEqual([`trust-${bystander.id}`]);
    expect((await logIn(email, "a-brand-new-password")).status).toBe(200);
  });
});

describe("soft delete", () => {
  // fails_when=a deleted user's refresh token or cookie still signs them in
  it("ends every session the user holds", async () => {
    const account = await passwordAccount(newEmail(), true);
    await softDeleteUser(account.id);
    expect(await sessionsOf(account.id)).toEqual([]);
    expect(await cookiesOf(account.id)).toEqual([]);
    // The delete renamed the address, so afterAll's by-address sweep misses it.
    await db.delete(users).where(eq(users.id, account.id));
  });
});

describe("logout", () => {
  it.each(["no body", "empty JSON", "refresh token"])("ends the session with %s", async (kind) => {
    const account = await passwordAccount(newEmail(), true);
    const destroy = vi.fn((done: () => void) => done());
    const req = request(app({ userId: account.id, destroy })).post("/api/auth/logout");
    if (kind === "refresh token") req.send({ refreshToken: "old-session-" + account.id });
    if (kind === "empty JSON") req.send({});
    await req.expect(200, { success: true });
    expect(destroy).toHaveBeenCalledOnce();
    expect(await sessionsOf(account.id)).toEqual(kind === "refresh token" ? [] : [account.oldSession]);
  });

  it("leaves another user's refresh token alone", async () => {
    const account = await passwordAccount(newEmail(), true);
    const other = await passwordAccount(newEmail(), true);
    await request(app({ userId: account.id, destroy: (done: () => void) => done() }))
      .post("/api/auth/logout").send({ refreshToken: "old-session-" + other.id }).expect(200);
    expect(await sessionsOf(other.id)).toEqual([other.oldSession]);
  });
});

describe("a sign in racing endUserSessions", () => {
  // What a login or refresh that read the user just before the end issues
  // just after it: the old epoch, on a refresh row the end's delete missed.
  async function racedSignIn() {
    const account = await passwordAccount(newEmail(), false);
    const [{ sessionEpoch: read }] = await db.select({ sessionEpoch: users.sessionEpoch }).from(users).where(eq(users.id, account.id));
    await endUserSessions(account.id);
    const refreshToken = `raced-${randomUUID()}`;
    await db.insert(refreshTokens).values({
      userId: account.id,
      token: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + 86_400_000),
      sessionEpoch: read,
    });
    const accessToken = generateAccessToken({ userId: account.id, email: "x", sessionEpoch: read });
    return { account, read, accessToken, refreshToken };
  }

  // fails_when=requireAuth takes an access token issued from a read made
  // before the end
  it("refuses its access token", async () => {
    const { accessToken } = await racedSignIn();
    expect((await me(accessToken)).status).toBe(401);
  });

  // fails_when=/refresh trades a refresh row issued before the end for a
  // fresh, current token
  it("refuses its refresh token", async () => {
    const { refreshToken } = await racedSignIn();
    expect((await refresh(refreshToken)).status).toBe(401);
  });

  // fails_when=requireAuth's cookie fallback takes a cookie session set
  // before the end
  it("refuses its cookie session", async () => {
    const { account, read } = await racedSignIn();
    const res = await request(app({ userId: account.id, email: "x", sessionEpoch: read })).get("/api/auth/me");
    expect(res.status).toBe(401);
    const current = await request(app({ userId: account.id, email: "x", sessionEpoch: read + 1 })).get("/api/auth/me");
    expect(current.status).toBe(200);
  });
});

describe("refresh", () => {
  // fails_when=the epoch check refuses a current sign in, or a refresh token
  // can be traded twice
  it("trades a current refresh token once, for tokens that work", async () => {
    const email = newEmail();
    await passwordAccount(email, true);
    const first = (await logIn(email)).body.data;

    const res = await refresh(first.refreshToken);
    expect(res.status).toBe(200);
    expect((await me(res.body.accessToken)).status).toBe(200);
    expect((await refresh(first.refreshToken)).status).toBe(401);
    expect((await refresh(res.body.refreshToken)).status).toBe(200);
  });

  // fails_when=two refreshes in the same instant both get tokens from one
  // refresh token (each read the row before either deleted it)
  it("trades one refresh token once when the requests arrive together", async () => {
    const email = newEmail();
    await passwordAccount(email, true);
    const { refreshToken } = (await logIn(email)).body.data;
    const results = await Promise.all(Array.from({ length: 5 }, () => refresh(refreshToken)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401, 401, 401]);
  });

  // fails_when=tokens issued before session_epoch existed (no claim) stop
  // working on deploy
  it("takes an access token with no epoch claim while the epoch is 0", async () => {
    const account = await passwordAccount(newEmail(), true);
    const legacy = generateAccessToken({ userId: account.id, email: "x" } as any);
    expect((await me(legacy)).status).toBe(200);
  });
});

describe("password change", () => {
  // fails_when=a session the old password opened (a refresh token, a cookie,
  // an access token) survives the change, or the one that made it is lost
  it("ends every other sign in and hands the caller a fresh pair", async () => {
    const email = newEmail();
    const account = await passwordAccount(email, true);
    const other = (await logIn(email)).body.data;
    const mine = (await logIn(email)).body.data;

    const res = await request(app())
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${mine.accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: "a-brand-new-password" });

    expect(res.status).toBe(200);
    expect((await me(other.accessToken)).status).toBe(401);
    expect((await refresh(other.refreshToken)).status).toBe(401);
    expect((await me(mine.accessToken)).status).toBe(401);
    expect(await cookiesOf(account.id)).toEqual([]);
    expect(await sessionsOf(account.id)).toEqual([hashRefreshToken(res.body.data.refreshToken)]);
    expect((await me(res.body.data.accessToken)).status).toBe(200);
    expect((await refresh(res.body.data.refreshToken)).status).toBe(200);
    expect((await logIn(email, "a-brand-new-password")).status).toBe(200);
  });

  // fails_when=a wrong current password still ends the sessions
  it("ends nothing when the current password is wrong", async () => {
    const email = newEmail();
    await passwordAccount(email, true);
    const mine = (await logIn(email)).body.data;

    const res = await request(app())
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${mine.accessToken}`)
      .send({ currentPassword: "not-it", newPassword: "a-brand-new-password" });

    expect(res.status).toBe(400);
    expect((await me(mine.accessToken)).status).toBe(200);
  });
});
