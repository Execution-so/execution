import { Router, Request, Response } from "express";
import crypto from "crypto";
import {
  getUserByEmail,
  createUser,
  updateUserLastLogin,
  endUserSessions,
  createWorkspace,
  addWorkspaceMember,
  createDefaultTeam,
  addUserToTeam,
} from "../storage";
import {
  generateAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  getRefreshTokenExpiry,
  generateSlug,
} from "../lib/auth";
import { db } from "../db";
import { refreshTokens, users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { startTrial } from "../lib/billing/trial-manager";
import { isInvitationRequired, isSignupOpen, isValidInvitationCode } from "../lib/invitation-code";
import { signupLimiter } from "../middleware/rate-limit";

const router = Router();

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const APP_URL = process.env.APP_URL || "http://localhost:3000";

/**
 * GET /api/auth/google
 * Redirects to Google OAuth authorization page
 */
router.get("/google", signupLimiter, (req: Request, res: Response) => {
  if (!GOOGLE_CLIENT_ID) {
    res.status(500).json({ error: "Google OAuth not configured" });
    return;
  }

  // Closed-beta gate: a valid invitation code on the init URL records a
  // signup grant on the session. Sign-in flows (existing users) do not need
  // one: the callback only enforces the grant when creating a new user.
  // Skipped when the invitation gate is off (self-hosted or OPEN_SIGNUP=true)
  // so arbitrary query values never stamp invitationGranted onto a session.
  const invitationCode = typeof req.query.invitation_code === "string"
    ? req.query.invitation_code
    : "";
  if (isInvitationRequired() && invitationCode) {
    if (!isValidInvitationCode(invitationCode)) {
      res.redirect(`${APP_URL}/signup?error=invalid_invitation_code`);
      return;
    }
    (req.session as any).invitationGranted = true;
  }

  // Generate random state for CSRF protection
  const state = crypto.randomBytes(32).toString("hex");
  (req.session as any).googleOAuthState = state;

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: `${APP_URL}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    access_type: "offline",
    state,
    prompt: "select_account",
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

/**
 * GET /api/auth/google/callback
 * Handles Google OAuth callback — exchanges code for token, finds/creates user
 */
router.get("/google/callback", async (req: Request, res: Response) => {
  try {
    const { code, state } = req.query;
    const savedState = (req.session as any).googleOAuthState;

    // Clear state from session immediately so it can't be replayed
    delete (req.session as any).googleOAuthState;

    // Strict CSRF protection — never proceed without valid state match
    if (
      !code ||
      typeof state !== "string" ||
      typeof savedState !== "string" ||
      state.length === 0 ||
      state !== savedState
    ) {
      console.error("[Google OAuth] State validation failed");
      res.redirect(`${APP_URL}/login?error=oauth_state_invalid`);
      return;
    }

    // Exchange code for access token
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: code as string,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: `${APP_URL}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenResponse.json();
    if (tokenData.error || !tokenData.access_token) {
      console.error("[Google OAuth] Token exchange failed:", tokenData.error, tokenData.error_description);
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    // Fetch Google user profile
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = await profileRes.json();

    if (!profile.id || !profile.email) {
      console.error("[Google OAuth] Failed to fetch profile");
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    const googleId = String(profile.id);
    const email = profile.email.toLowerCase();
    const fullName = profile.name || email.split("@")[0];
    // Google avatar URLs can exceed 500 chars with query params; drop if too long
    const rawAvatar = profile.picture || null;
    const avatarUrl = rawAvatar && rawAvatar.length <= 500 ? rawAvatar : null;
    let isNewUser = false;

    // 1. Find by googleId
    const [existingByGoogle] = await db
      .select()
      .from(users)
      .where(eq(users.googleId, googleId))
      .limit(1);

    let user = existingByGoogle;

    // From here on the address decides who this is, so Google must have
    // confirmed it: an unconfirmed one neither links nor creates an account.
    if (!user && profile.verified_email !== true) {
      console.error("[Google OAuth] Google has not verified this address");
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    if (!user) {
      // 2. Find by email, link googleId to the existing account
      const existingByEmail = await getUserByEmail(email);
      if (existingByEmail) {
        // Google just proved this address. Nobody proved it for an unconfirmed
        // account, so its password and sessions may be someone else's who
        // registered the address first: confirm it, drop both.
        const unconfirmed = !existingByEmail.emailVerified;
        const link = {
          googleId,
          avatarUrl: avatarUrl || existingByEmail.avatarUrl,
          updatedAt: new Date(),
          ...(unconfirmed ? { emailVerified: true, passwordHash: null } : {}),
        };
        const sessionEpoch = await db.transaction(async (tx) => {
          await tx.update(users).set(link).where(eq(users.id, existingByEmail.id));
          return unconfirmed ? endUserSessions(existingByEmail.id, tx) : existingByEmail.sessionEpoch;
        });
        user = { ...existingByEmail, ...link, sessionEpoch };
      }
    }

    if (!user) {
      // Closed-beta gate: new user creation requires a signup grant set at
      // the init endpoint via ?invitation_code=. Existing-user sign-in above
      // already returned without reaching here.
      if (isInvitationRequired() && !(req.session as any).invitationGranted) {
        res.redirect(`${APP_URL}/signup?error=invitation_required`);
        return;
      }
      // Self-hosted: closed after the first account. The sign up page says so.
      if (!(await isSignupOpen())) {
        res.redirect(`${APP_URL}/signup?error=signup_closed`);
        return;
      }
      delete (req.session as any).invitationGranted;

      // 3. Create new user + workspace + default team
      isNewUser = true;
      user = await createUser({
        email,
        fullName,
        googleId,
        avatarUrl,
        passwordHash: null,
        status: "active",
        emailVerified: profile.verified_email === true,
      });

      // Create default workspace
      const workspaceName = fullName.split(" ")[0] + "'s Workspace";
      const workspace = await createWorkspace({
        name: workspaceName,
        slug: generateSlug(workspaceName),
      });

      await addWorkspaceMember({
        workspaceId: workspace.id,
        userId: user.id,
        role: "owner",
        joinedAt: new Date(),
      });

      // Default "Company" team, with its owner as lead (as POST /api/workspaces)
      const companyTeam = await createDefaultTeam(workspace.id);
      await addUserToTeam({ userId: user.id, teamId: companyTeam.id, role: "lead", isPrimaryTeam: true });

      // Billing trial, one retry (a trial that never starts locks the workspace)
      await startTrial(workspace.id);

      // Day-0 dashboard snapshot — best-effort.
      try {
        const { computeAndUpsertSnapshot } = await import(
          "../lib/dashboard/metric-snapshot"
        );
        await computeAndUpsertSnapshot(workspace.id);
      } catch (snapshotErr) {
        console.warn(
          "[Google OAuth] Day-0 dashboard snapshot failed (non-fatal):",
          snapshotErr,
        );
      }
    }

    // The status check password login makes: a deleted, suspended or pending
    // account gets no tokens (a deleted one keeps its Google id).
    if (user.status !== "active") {
      console.error("[Google OAuth] Refused a sign in to an account that is not active");
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    // Generate JWT tokens
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      sessionEpoch: user.sessionEpoch,
    });
    const refreshToken = generateRefreshToken();

    await db.insert(refreshTokens).values({
      userId: user.id,
      token: hashRefreshToken(refreshToken),
      expiresAt: getRefreshTokenExpiry(),
      sessionEpoch: user.sessionEpoch,
    });

    // Update session and last login
    (req.session as any).userId = user.id;
    (req.session as any).email = user.email;
    (req.session as any).sessionEpoch = user.sessionEpoch;
    await updateUserLastLogin(user.id);

    // Redirect to frontend callback page with tokens
    const params = new URLSearchParams({
      token: accessToken,
      refresh: refreshToken,
      isNew: isNewUser ? "true" : "false",
    });

    // After the #: a browser never sends it, so no proxy or edge log records
    // the tokens.
    res.redirect(`${APP_URL}/auth/google/callback#${params.toString()}`);
  } catch (error: any) {
    console.error("[Google OAuth] Callback error:", error?.message, error?.stack);
    const detail = encodeURIComponent(error?.message?.substring(0, 200) || "unknown");
    res.redirect(`${APP_URL}/login?error=oauth_failed&detail=${detail}`);
  }
});

export default router;
