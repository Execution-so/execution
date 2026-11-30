/**
 * A self-hosted server closes sign up after its first account (spec R9).
 *
 * Three routes create an account by sign up: the email form, and the Google
 * and GitHub callbacks. Each has to stop before it creates anything, and the
 * email form before it even looks the address up.
 *
 * Harness test: storage, the database and the two providers are stand-ins, and
 * the gate (isSignupOpen) is switched by hand. The gate's own rule, with its
 * query, is tested in lib/invitation-code.test.ts.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const before = vi.hoisted(() => {
  const selfHosted = process.env.SELF_HOSTED;
  // No invitation code, as on a self-hosted server.
  process.env.SELF_HOSTED = "true";
  process.env.JWT_SECRET ||= "test-jwt-secret";
  return { selfHosted };
});

const gate = vi.hoisted(() => ({ open: false }));
vi.mock("../lib/invitation-code", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/invitation-code")>()),
  isSignupOpen: vi.fn(async () => gate.open),
}));

const storage = vi.hoisted(() => ({ getUserByEmail: vi.fn(), createUser: vi.fn() }));
vi.mock("../storage", () => storage);

// Nobody is known by a Google or GitHub id: a caller is known by address
// (storage.getUserByEmail) or is a new person.
vi.mock("../db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  },
}));

import { isSignupOpen, SIGNUP_CLOSED_MESSAGE } from "../lib/invitation-code";
import authRouter from "./auth";
import githubAuthRouter from "./github-auth";
import googleAuthRouter from "./google-auth";

const PROVIDER_ANSWERS: Record<string, unknown> = {
  "https://github.com/login/oauth/access_token": { access_token: "t" },
  "https://api.github.com/user": { id: 7, login: "newperson", name: "New Person" },
  "https://api.github.com/user/emails": [{ email: "new@example.test", primary: true, verified: true }],
  "https://oauth2.googleapis.com/token": { access_token: "t" },
  "https://www.googleapis.com/oauth2/v2/userinfo": { id: "g7", email: "new@example.test", verified_email: true, name: "New Person" },
};

function app() {
  const server = express();
  server.use(express.json());
  // The state each callback expects to find in the session.
  server.use((req, _res, next) => {
    (req as any).session = { githubOAuthState: "st", googleOAuthState: "st" };
    next();
  });
  server.use("/api/auth", authRouter);
  server.use("/api/auth", githubAuthRouter);
  server.use("/api/auth", googleAuthRouter);
  return server;
}

const newPerson = { email: "new@example.test", password: "a-long-password", fullName: "New Person" };

beforeEach(() => {
  gate.open = false;
  vi.mocked(isSignupOpen).mockClear();
  storage.getUserByEmail.mockReset().mockResolvedValue(undefined);
  // Stops an open sign up right after the gate, without the rest of the route.
  storage.createUser.mockReset().mockRejectedValue(new Error("stop here"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => ({ ok: true, json: async () => PROVIDER_ANSWERS[String(url)] })),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
  if (before.selfHosted === undefined) delete process.env.SELF_HOSTED;
  else process.env.SELF_HOSTED = before.selfHosted;
});

describe("sign up while it is closed", () => {
  // fails_when=the email form creates an account on a closed server, or tells
  // a stranger which addresses already have one
  it("the email form answers 403 before it looks the address up", async () => {
    const res = await request(app()).post("/api/auth/signup").send(newPerson);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ success: false, error: SIGNUP_CLOSED_MESSAGE, code: "signup_closed" });
    expect(storage.getUserByEmail).not.toHaveBeenCalled();
    expect(storage.createUser).not.toHaveBeenCalled();
  });

  // fails_when=a new person gets an account on a closed server by coming in
  // through Google or GitHub instead of the form
  it.each([
    ["GitHub", "/api/auth/github/callback?code=c&state=st"],
    ["Google", "/api/auth/google/callback?code=c&state=st"],
  ])("a new person from %s is sent to the sign up page, and no account is made", async (_provider, path) => {
    const res = await request(app()).get(path);

    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/\/signup\?error=signup_closed$/);
    // The control for this stand-in: the route did reach the new person branch.
    expect(storage.getUserByEmail).toHaveBeenCalledWith("new@example.test");
    expect(storage.createUser).not.toHaveBeenCalled();
  });

  // Signing in is not sign up. fails_when=the gate sits in front of people who
  // already have an account, and locks them out of Google and GitHub
  it.each([
    ["GitHub", "/api/auth/github/callback?code=c&state=st"],
    ["Google", "/api/auth/google/callback?code=c&state=st"],
  ])("someone with an account signs in through %s and never meets the gate", async (_provider, path) => {
    storage.getUserByEmail.mockResolvedValue({ id: "u-existing", email: "new@example.test", emailVerified: true });
    const res = await request(app()).get(path);

    expect(isSignupOpen).not.toHaveBeenCalled();
    expect(res.status).toBe(302);
    expect(res.headers.location).not.toMatch(/signup_closed/);
    expect(storage.createUser).not.toHaveBeenCalled();
  });

  it("says so in the sign up options", async () => {
    const res = await request(app()).get("/api/auth/signup-options");
    expect(res.body.data).toMatchObject({ invitationRequired: false, signupOpen: false, noAccountYet: false });
  });
});

describe("sign up while it is open", () => {
  beforeEach(() => {
    gate.open = true;
  });

  it("the email form goes on to the address lookup", async () => {
    storage.getUserByEmail.mockResolvedValue({ id: "u-existing" });
    const res = await request(app()).post("/api/auth/signup").send(newPerson);

    expect(res.status).toBe(409);
    expect(storage.getUserByEmail).toHaveBeenCalledWith("new@example.test");
  });

  it.each([
    ["GitHub", "/api/auth/github/callback?code=c&state=st"],
    ["Google", "/api/auth/google/callback?code=c&state=st"],
  ])("a new person from %s gets as far as the account", async (_provider, path) => {
    const res = await request(app()).get(path);

    expect(storage.createUser).toHaveBeenCalledTimes(1);
    expect(res.headers.location).not.toMatch(/signup_closed/);
  });

  it("says so in the sign up options", async () => {
    const res = await request(app()).get("/api/auth/signup-options");
    expect(res.body.data).toMatchObject({ invitationRequired: false, signupOpen: true, noAccountYet: true });
  });

  it("is not a server with no account yet when OPEN_SIGNUP keeps sign up open", async () => {
    process.env.OPEN_SIGNUP = "true";
    try {
      const res = await request(app()).get("/api/auth/signup-options");
      expect(res.body.data).toMatchObject({ signupOpen: true, noAccountYet: false });
    } finally {
      delete process.env.OPEN_SIGNUP;
    }
  });
});
