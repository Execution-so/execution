/**
 * Cloud signup invitation-gate switch (OPEN_SIGNUP=true).
 *
 * By default on Cloud, email signup and new-account Google/GitHub OAuth
 * callbacks require a valid SIGNUP_INVITATION_CODE. Setting OPEN_SIGNUP=true
 * (exact lowercase) opens all three paths without a code, without changing
 * self-hosted semantics or stamping invitationGranted onto sessions from
 * arbitrary query params.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const saved = vi.hoisted(() => {
  const before = {
    selfHosted: process.env.SELF_HOSTED,
    openSignup: process.env.OPEN_SIGNUP,
    code: process.env.SIGNUP_INVITATION_CODE,
    jwt: process.env.JWT_SECRET,
    googleId: process.env.GOOGLE_CLIENT_ID,
    googleSecret: process.env.GOOGLE_CLIENT_SECRET,
    githubId: process.env.GITHUB_CLIENT_ID,
    githubSecret: process.env.GITHUB_CLIENT_SECRET,
  };
  delete process.env.SELF_HOSTED;
  delete process.env.OPEN_SIGNUP;
  process.env.SIGNUP_INVITATION_CODE = "BETA-ONLY";
  process.env.JWT_SECRET ||= "test-jwt-secret";
  process.env.GOOGLE_CLIENT_ID ||= "test-google-id";
  process.env.GOOGLE_CLIENT_SECRET ||= "test-google-secret";
  process.env.GITHUB_CLIENT_ID ||= "test-github-id";
  process.env.GITHUB_CLIENT_SECRET ||= "test-github-secret";
  return before;
});

vi.mock("../middleware/rate-limit", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    loginLimiter: pass,
    loginEmailLimiter: pass,
    signupLimiter: pass,
    passwordResetLimiter: pass,
    passwordResetEmailLimiter: pass,
    tokenSubmitLimiter: pass,
  };
});

const storage = vi.hoisted(() => ({ getUserByEmail: vi.fn(), createUser: vi.fn() }));
vi.mock("../storage", () => storage);

vi.mock("../db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  },
}));

import authRouter from "./auth";
import githubAuthRouter from "./github-auth";
import googleAuthRouter from "./google-auth";

const PROVIDER_ANSWERS: Record<string, unknown> = {
  "https://github.com/login/oauth/access_token": { access_token: "t" },
  "https://api.github.com/user": { id: 42, login: "trialuser", name: "Trial User" },
  "https://api.github.com/user/emails": [{ email: "trial@example.test", primary: true, verified: true }],
  "https://oauth2.googleapis.com/token": { access_token: "t" },
  "https://www.googleapis.com/oauth2/v2/userinfo": {
    id: "g42",
    email: "trial@example.test",
    verified_email: true,
    name: "Trial User",
  },
};

function makeApp(session: Record<string, unknown> = { githubOAuthState: "st", googleOAuthState: "st" }) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    (req as any).session = session;
    next();
  });
  server.use("/api/auth", authRouter);
  server.use("/api/auth", githubAuthRouter);
  server.use("/api/auth", googleAuthRouter);
  return server;
}

const newPerson = { email: "trial@example.test", password: "a-long-password", fullName: "Trial User" };

beforeEach(() => {
  delete process.env.SELF_HOSTED;
  delete process.env.OPEN_SIGNUP;
  process.env.SIGNUP_INVITATION_CODE = "BETA-ONLY";
  storage.getUserByEmail.mockReset().mockResolvedValue(undefined);
  storage.createUser.mockReset().mockRejectedValue(new Error("stop after gate"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => ({ ok: true, json: async () => PROVIDER_ANSWERS[String(url)] })),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const [key, value] of [
    ["SELF_HOSTED", saved.selfHosted],
    ["OPEN_SIGNUP", saved.openSignup],
    ["SIGNUP_INVITATION_CODE", saved.code],
    ["JWT_SECRET", saved.jwt],
    ["GOOGLE_CLIENT_ID", saved.googleId],
    ["GOOGLE_CLIENT_SECRET", saved.googleSecret],
    ["GITHUB_CLIENT_ID", saved.githubId],
    ["GITHUB_CLIENT_SECRET", saved.githubSecret],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("Cloud signup with OPEN_SIGNUP unset (default closed beta)", () => {
  it("reports invitationRequired: true in signup-options", async () => {
    const res = await request(makeApp()).get("/api/auth/signup-options");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      invitationRequired: true,
      signupOpen: true,
      noAccountYet: false,
    });
  });

  it("refuses email signup without an invitation code before looking up the email", async () => {
    const res = await request(makeApp()).post("/api/auth/signup").send(newPerson);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Invalid invitation code");
    expect(storage.getUserByEmail).not.toHaveBeenCalled();
    expect(storage.createUser).not.toHaveBeenCalled();
  });

  it.each([
    ["GitHub", "/api/auth/github/callback?code=c&state=st"],
    ["Google", "/api/auth/google/callback?code=c&state=st"],
  ])("refuses a new %s user without a session invitation grant", async (_provider, path) => {
    const res = await request(makeApp()).get(path);
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/\/signup\?error=invitation_required$/);
    expect(storage.createUser).not.toHaveBeenCalled();
  });

  it("stays gated when OPEN_SIGNUP is not exact lowercase true", async () => {
    process.env.OPEN_SIGNUP = "TRUE";
    const opts = await request(makeApp()).get("/api/auth/signup-options");
    expect(opts.body.data.invitationRequired).toBe(true);

    const res = await request(makeApp()).post("/api/auth/signup").send(newPerson);
    expect(res.status).toBe(403);
  });
});

describe("Cloud signup with OPEN_SIGNUP=true", () => {
  beforeEach(() => {
    process.env.OPEN_SIGNUP = "true";
  });

  it("reports invitationRequired: false and signupOpen: true in signup-options", async () => {
    const res = await request(makeApp()).get("/api/auth/signup-options");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      invitationRequired: false,
      signupOpen: true,
      noAccountYet: false,
    });
  });

  it("allows email signup without an invitation code", async () => {
    storage.getUserByEmail.mockResolvedValue({ id: "u-existing" });
    const res = await request(makeApp()).post("/api/auth/signup").send(newPerson);
    expect(res.status).toBe(409);
    expect(storage.getUserByEmail).toHaveBeenCalledWith("trial@example.test");
  });

  it("allows email signup even if an old client submits a stale invitation code", async () => {
    storage.getUserByEmail.mockResolvedValue({ id: "u-existing" });
    const res = await request(makeApp())
      .post("/api/auth/signup")
      .send({ ...newPerson, invitationCode: "STALE-CODE" });
    expect(res.status).toBe(409);
    expect(storage.getUserByEmail).toHaveBeenCalledWith("trial@example.test");
  });

  it.each([
    ["GitHub", "/api/auth/github/callback?code=c&state=st"],
    ["Google", "/api/auth/google/callback?code=c&state=st"],
  ])("allows a new %s user through the callback without an invitation grant", async (_provider, path) => {
    const res = await request(makeApp()).get(path);
    expect(storage.createUser).toHaveBeenCalledTimes(1);
    expect(res.headers.location).not.toMatch(/invitation_required/);
  });

  // fails_when=passing ?invitation_code=junk while OPEN_SIGNUP=true stamps invitationGranted
  // onto the session, which could bypass the gate if OPEN_SIGNUP is later turned off
  it.each([
    ["GitHub", "/api/auth/github?invitation_code=junk", /^https:\/\/github\.com\/login\/oauth\/authorize\?/],
    ["Google", "/api/auth/google?invitation_code=junk", /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/],
  ])("%s init ignores query invitation_code and does not stamp invitationGranted", async (_provider, path, expectedLocation) => {
    const session: Record<string, unknown> = {};
    const res = await request(makeApp(session)).get(path);
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(expectedLocation);
    expect(session.invitationGranted).toBeUndefined();
  });
});
