import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { PACE_SYSTEM_USER_ID } from "../scripts/seed-pace-system-user";
import { isInvitationRequired, isSignupOpen, isValidInvitationCode } from "./invitation-code";

// The one query the module makes: "is there an account?". `rows` is its
// answer, `where` the condition it was asked with.
const accounts = vi.hoisted(() => ({ rows: [] as unknown[], where: undefined as unknown, asked: 0 }));
vi.mock("../db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (condition: unknown) => {
          accounts.where = condition;
          accounts.asked++;
          return { limit: async () => accounts.rows };
        },
      }),
    }),
  },
}));

const ORIGINAL = {
  code: process.env.SIGNUP_INVITATION_CODE,
  self: process.env.SELF_HOSTED,
  open: process.env.OPEN_SIGNUP,
};

afterEach(() => {
  for (const [key, value] of [
    ["SIGNUP_INVITATION_CODE", ORIGINAL.code],
    ["SELF_HOSTED", ORIGINAL.self],
    ["OPEN_SIGNUP", ORIGINAL.open],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("invitation code on Cloud", () => {
  beforeEach(() => {
    delete process.env.SELF_HOSTED;
    delete process.env.OPEN_SIGNUP;
  });

  // protects=no code ships in the source; fails_when=a built-in default comes back
  it("accepts nothing when SIGNUP_INVITATION_CODE is unset", () => {
    delete process.env.SIGNUP_INVITATION_CODE;
    expect(isInvitationRequired()).toBe(true);
    expect(isValidInvitationCode("")).toBe(false);
    expect(isValidInvitationCode("anything")).toBe(false);
  });

  it("accepts nothing when the env var is blank", () => {
    process.env.SIGNUP_INVITATION_CODE = "   ";
    expect(isValidInvitationCode("")).toBe(false);
    expect(isValidInvitationCode("   ")).toBe(false);
  });

  it("accepts the env code, trimmed on both sides, case-sensitive", () => {
    process.env.SIGNUP_INVITATION_CODE = "  TEST-CODE  ";
    expect(isValidInvitationCode("TEST-CODE")).toBe(true);
    expect(isValidInvitationCode("  TEST-CODE ")).toBe(true);
    expect(isValidInvitationCode("test-code")).toBe(false);
    expect(isValidInvitationCode("")).toBe(false);
    expect(isValidInvitationCode(undefined)).toBe(false);
    expect(isValidInvitationCode(12345)).toBe(false);
  });

  // fails_when=OPEN_SIGNUP=true on Cloud still blocks signup behind an invitation code
  it("opens signup without an invitation code when OPEN_SIGNUP=true", () => {
    process.env.OPEN_SIGNUP = "true";
    delete process.env.SIGNUP_INVITATION_CODE;
    expect(isInvitationRequired()).toBe(false);
    expect(isValidInvitationCode(undefined)).toBe(true);
    expect(isValidInvitationCode("")).toBe(true);
    expect(isValidInvitationCode("stale-code")).toBe(true);
  });

  // fails_when=leaving SIGNUP_INVITATION_CODE set overrides OPEN_SIGNUP=true
  it("ignores SIGNUP_INVITATION_CODE when OPEN_SIGNUP=true", () => {
    process.env.OPEN_SIGNUP = "true";
    process.env.SIGNUP_INVITATION_CODE = "BETA-ONLY";
    expect(isInvitationRequired()).toBe(false);
    expect(isValidInvitationCode(undefined)).toBe(true);
    expect(isValidInvitationCode("wrong-code")).toBe(true);
  });

  // fails_when=a typo in OPEN_SIGNUP accidentally opens Cloud signup
  it("requires exact lowercase OPEN_SIGNUP=true on Cloud", () => {
    process.env.SIGNUP_INVITATION_CODE = "BETA-ONLY";
    for (const other of ["TRUE", "1", "yes", " true ", "false", ""]) {
      process.env.OPEN_SIGNUP = other;
      expect(isInvitationRequired()).toBe(true);
      expect(isValidInvitationCode("")).toBe(false);
      expect(isValidInvitationCode("BETA-ONLY")).toBe(true);
    }
  });
});

describe("invitation code on self-host", () => {
  // fails_when=self-host signup still needs a code
  it("has no gate", () => {
    process.env.SELF_HOSTED = "true";
    delete process.env.SIGNUP_INVITATION_CODE;
    expect(isInvitationRequired()).toBe(false);
    expect(isValidInvitationCode(undefined)).toBe(true);
    expect(isValidInvitationCode("")).toBe(true);
  });
});

// Spec R9: the first person in owns the install, everyone after is invited.
describe("sign up on self-host", () => {
  beforeEach(() => {
    process.env.SELF_HOSTED = "true";
    delete process.env.OPEN_SIGNUP;
    accounts.rows = [];
    accounts.where = undefined;
    accounts.asked = 0;
  });

  // fails_when=a server that has its first account still lets anyone who can reach it sign up
  it("is open until the first account exists, and closed from then on", async () => {
    expect(await isSignupOpen()).toBe(true);
    accounts.rows = [{ x: 1 }];
    expect(await isSignupOpen()).toBe(false);
  });

  // The Pace system user is a row in `users` from the first boot.
  // fails_when=it counts as the first account, so a new install refuses its first sign up
  it("does not count the Pace system user as an account", async () => {
    await isSignupOpen();
    const asked = new PgDialect().sqlToQuery(accounts.where as SQL);
    expect(asked.sql).toBe('"users"."id" <> $1');
    expect(asked.params).toEqual([PACE_SYSTEM_USER_ID]);
  });

  it("stays open with OPEN_SIGNUP=true, and with that exact value only", async () => {
    accounts.rows = [{ x: 1 }];
    process.env.OPEN_SIGNUP = "true";
    expect(await isSignupOpen()).toBe(true);
    for (const other of ["TRUE", "1", "yes", ""]) {
      process.env.OPEN_SIGNUP = other;
      expect(await isSignupOpen()).toBe(false);
    }
  });
});

describe("sign up on Cloud", () => {
  // The invitation code is Cloud's gate. fails_when=Cloud closes after its first account
  it("is not closed by this gate, and does not ask the database", async () => {
    delete process.env.SELF_HOSTED;
    delete process.env.OPEN_SIGNUP;
    accounts.rows = [{ x: 1 }];
    accounts.asked = 0;
    expect(await isSignupOpen()).toBe(true);
    expect(accounts.asked).toBe(0);
  });
});
