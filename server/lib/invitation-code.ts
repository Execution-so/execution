/**
 * Who may create an account by sign up. Two gates, one for each edition.
 *
 * Cloud: closed beta by default. All signup paths (email, GitHub OAuth, Google
 * OAuth) require a valid invitation code. Existing users signing in via OAuth
 * are unaffected: the check fires only when a new user is about to be created.
 * The code comes only from SIGNUP_INVITATION_CODE, so no value ships in the
 * source. Unset on Cloud means no code is valid (signup closed). Setting
 * OPEN_SIGNUP=true (lowercase) opens Cloud sign up without an invitation code.
 *
 * Self-hosted (SELF_HOSTED=true): no invitation code. Sign up is open until
 * the install has its first account and closed from then on (isSignupOpen),
 * unless OPEN_SIGNUP=true (lowercase) keeps it open.
 */
import { ne, sql } from "drizzle-orm";
import { users } from "@shared/schema";
import { db } from "../db";
import { PACE_SYSTEM_USER_ID } from "../scripts/seed-pace-system-user";
import { isSelfHosted } from "./billing/tier-config";

function isOpenSignup(): boolean {
  return process.env.OPEN_SIGNUP === "true";
}

export function isInvitationRequired(): boolean {
  return !isSelfHosted() && !isOpenSignup();
}

export function isValidInvitationCode(candidate: unknown): boolean {
  if (!isInvitationRequired()) return true;
  const code = process.env.SIGNUP_INVITATION_CODE?.trim();
  if (!code || typeof candidate !== "string") return false;
  return candidate.trim() === code;
}

/** What a refused sign up is told, on the form and by the API. */
export const SIGNUP_CLOSED_MESSAGE =
  "Sign up is closed on this server. Ask someone on the team for an invite link.";

/** A self-hosted server without OPEN_SIGNUP: sign up is open only until its first account. */
export function closesAfterFirstAccount(): boolean {
  return isSelfHosted() && !isOpenSignup();
}

/**
 * Whether sign up may create a new account right now.
 *
 * Cloud: always, the invitation code above is its gate (unless OPEN_SIGNUP=true).
 *
 * Self-hosted: until the first account exists. The first person in owns the
 * install, and everyone after joins by an invite link, whose route creates the
 * account itself and never asks here. OPEN_SIGNUP=true keeps sign up open to
 * anyone who can reach the server.
 *
 * The Pace system user is a row in `users` from the first boot and is nobody's
 * account, so it does not count.
 */
export async function isSignupOpen(): Promise<boolean> {
  if (!closesAfterFirstAccount()) return true;
  // ponytail: two first sign ups in the same instant both pass. The window is
  // the first minutes of an install that listens on 127.0.0.1 by default; a
  // unique "first account" marker closes it if that ever matters.
  const account = await db
    .select({ x: sql<number>`1` })
    .from(users)
    .where(ne(users.id, PACE_SYSTEM_USER_ID))
    .limit(1);
  return account.length === 0;
}
