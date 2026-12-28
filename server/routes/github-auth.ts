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

const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID || "";
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET || "";
const APP_URL = process.env.APP_URL || "http://localhost:3000";

/**
 * GET /api/auth/github
 * Redirects to GitHub OAuth authorization page
 */
router.get("/github", signupLimiter, (req: Request, res: Response) => {
  if (!GITHUB_CLIENT_ID) {
    res.status(500).json({ error: "GitHub OAuth not configured" });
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
  (req.session as any).githubOAuthState = state;

  const params = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID,
    redirect_uri: `${APP_URL}/api/auth/github/callback`,
    scope: "user:email",
    state,
  });

  res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
});

/**
 * GET /api/auth/github/callback
 * Handles GitHub OAuth callback — exchanges code for token, finds/creates user
 */
router.get("/github/callback", async (req: Request, res: Response) => {
  try {
    const { code, state } = req.query;
    const savedState = (req.session as any).githubOAuthState;

    // Validate state for CSRF protection
    if (!code || !state || state !== savedState) {
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    // Clear state from session
    delete (req.session as any).githubOAuthState;

    // Exchange code for access token
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code,
      }),
    });

    const tokenData = await tokenResponse.json();
    if (tokenData.error || !tokenData.access_token) {
      console.error("[GitHub OAuth] Token exchange failed:", tokenData.error);
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    // Fetch GitHub user profile and emails in parallel
    const [profileRes, emailsRes] = await Promise.all([
      fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" },
      }),
      fetch("https://api.github.com/user/emails", {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" },
      }),
    ]);

    const profile = await profileRes.json();
    const emails = await emailsRes.json();

    if (!profile.id) {
      console.error("[GitHub OAuth] Failed to fetch profile");
      res.redirect(`${APP_URL}/login?error=oauth_failed`);
      return;
    }

    // Only an address GitHub reports as verified, primary first. The address
    // links and creates accounts below, so the unchecked profile.email is
    // never a fallback.
    const verified = Array.isArray(emails) ? emails.filter((e: any) => e.verified === true) : [];
    const primaryEmail: string | undefined = (verified.find((e: any) => e.primary) ?? verified[0])?.email;

    if (!primaryEmail) {
      res.redirect(`${APP_URL}/login?error=no_email`);
      return;
    }

    const githubId = String(profile.id);
    const fullName = profile.name || profile.login || "GitHub User";
    const avatarUrl = profile.avatar_url || null;
    let isNewUser = false;

    // 1. Find by githubId
    const [existingByGithub] = await db
      .select()
      .from(users)
      .where(eq(users.githubId, githubId))
      .limit(1);

    let user = existingByGithub;

    if (!user) {
      // 2. Find by email, link githubId to the existing account
      const existingByEmail = await getUserByEmail(primaryEmail.toLowerCase());
      if (existingByEmail) {
        // GitHub just proved this address. Nobody proved it for an unconfirmed
        // account, so its password and sessions may be someone else's who
        // registered the address first: confirm it, drop both.
        const unconfirmed = !existingByEmail.emailVerified;
        const link = {
          githubId,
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
        email: primaryEmail.toLowerCase(),
        fullName,
        githubId,
        avatarUrl,
        passwordHash: null,
        status: "active",
        emailVerified: true,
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
          "[GitHub OAuth] Day-0 dashboard snapshot failed (non-fatal):",
          snapshotErr,
        );
      }
    }

    // The status check password login makes: a deleted, suspended or pending
    // account gets no tokens (a deleted one keeps its GitHub id).
    if (user.status !== "active") {
      console.error("[GitHub OAuth] Refused a sign in to an account that is not active");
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
    res.redirect(`${APP_URL}/auth/github/callback#${params.toString()}`);
  } catch (error) {
    console.error("[GitHub OAuth] Callback error:", error);
    res.redirect(`${APP_URL}/login?error=oauth_failed`);
  }
});

export default router;
