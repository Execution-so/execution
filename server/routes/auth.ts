import { Router, Request, Response } from "express";
import { z } from "zod";
import { BRAND } from "@shared/brand";
import {
  hashPassword,
  verifyPassword,
  generateAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  getRefreshTokenExpiry,
  sanitizeUser,
  generateSlug,
  generateMagicLinkToken,
} from "../lib/auth";
import {
  getUserByEmail,
  createUser,
  updateUserLastLogin,
  endUserSessions,
  createWorkspace,
  addWorkspaceMember,
  createDefaultTeam,
  addUserToTeam,
  getUserWorkspaces,
  getUser,
} from "../storage";
import { startTrial } from "../lib/billing/trial-manager";
import {
  isInvitationRequired,
  isSignupOpen,
  closesAfterFirstAccount,
  isValidInvitationCode,
  SIGNUP_CLOSED_MESSAGE,
} from "../lib/invitation-code";
import { requireAuth } from "../middleware/auth";
import {
  loginLimiter,
  loginEmailLimiter,
  signupLimiter,
  passwordResetLimiter,
  passwordResetEmailLimiter,
  tokenSubmitLimiter,
} from "../middleware/rate-limit";
import { sendEmail, isEmailConfigured } from "../lib/email";
import { renderVerifyEmail, renderPasswordResetEmail } from "../lib/email-templates";
import { db } from "../db";
import { refreshTokens, magicLinks, users } from "@shared/schema";
import { eq, and } from "drizzle-orm";

const APP_URL = process.env.APP_URL || "http://localhost:3000";

const ATTENTION_SLOT_KEYS = [
  "drift",
  "agent_actions",
  "decisions",
  "pace_insights",
  "overdue_checkins",
  "at_risk_krs",
] as const;
type AttentionSlotKey = (typeof ATTENTION_SLOT_KEYS)[number];

const router = Router();

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const signupSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").optional(),
  fullName: z.string().min(2, "Name must be at least 2 characters"),
  jobTitle: z.string().max(255).optional(),
  workspaceName: z.string().min(2, "Workspace name must be at least 2 characters").optional(),
  invitationCode: z.string().optional(), // checked by isValidInvitationCode; skipped on self-host or OPEN_SIGNUP=true
});

const logoutSchema = z.object({ refreshToken: z.string().optional() });

const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

// ============================================================================
// ROUTES
// ============================================================================

/**
 * GET /api/auth/signup-options
 * Public. Tells the signup form whether to ask for an invitation code and
 * whether sign up is open at all (a self-hosted install closes it after its
 * first account), and the forgot password page whether this server can mail a
 * reset link.
 */
router.get("/signup-options", async (_req: Request, res: Response) => {
  try {
    const signupOpen = await isSignupOpen();
    res.json({
      success: true,
      data: {
        invitationRequired: isInvitationRequired(),
        signupOpen,
        // A self-hosted server with no account yet: its first visitor signs up.
        noAccountYet: signupOpen && closesAfterFirstAccount(),
        emailConfigured: isEmailConfigured(),
      },
    });
  } catch (err) {
    console.error("[auth/signup-options] error:", err);
    res.status(500).json({ success: false, error: "Could not read the sign up options" });
  }
});

/**
 * GET /api/auth/providers
 * Public. Which "Continue with" providers this server is set up for, so the
 * sign in and sign up forms offer only those. A self-hosted install has
 * neither until its admin adds a provider's id and secret, and the provider's
 * route answers a raw 500 without them.
 */
router.get("/providers", (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
  });
});

/**
 * POST /api/auth/signup
 * Register a new user and optionally create their first workspace
 */
router.post("/signup", signupLimiter, async (req: Request, res: Response) => {
  try {
    const validation = signupSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        success: false,
        error: "Validation failed",
        details: validation.error.flatten().fieldErrors,
      });
    }

    if (!isValidInvitationCode(validation.data.invitationCode)) {
      return res.status(403).json({
        success: false,
        error: "Invalid invitation code",
        details: { invitationCode: ["This invitation code isn't valid."] },
      });
    }

    // Before the email lookup below, so a closed server says nothing about
    // which addresses already have an account.
    if (!(await isSignupOpen())) {
      return res.status(403).json({ success: false, error: SIGNUP_CLOSED_MESSAGE, code: "signup_closed" });
    }

    const { fullName, jobTitle, workspaceName } = validation.data;
    const email = validation.data.email.toLowerCase().trim();
    const password = validation.data.password;

    // Check if user already exists
    const existingUser = await getUserByEmail(email);
    if (existingUser) {
      return res.status(409).json({ success: false, error: "Email already registered" });
    }

    // Hash password (null for OAuth-only users)
    const passwordHash = password ? await hashPassword(password) : null;

    // Create user
    const user = await createUser({
      email,
      passwordHash,
      fullName,
      jobTitle: jobTitle || null,
      status: "active",
      emailVerified: false,
    });

    // Email verification skipped during beta — can be added as profile nudge later

    // Always create a workspace at signup. The V2 form doesn't ask for a
    // workspaceName, but the onboarding flow that follows REQUIRES a workspace
    // (conversation persistence, /generate-okrs, default team for OKR storage,
    // billing trial). Pre-2026-05-09 fix: email-signup users got no workspace,
    // hit /generate-okrs with null conversationId, and saw fake placeholder
    // OKRs. Google + GitHub OAuth signups already do this — parity fix.
    const firstName = fullName.split(" ")[0];
    const resolvedWorkspaceName = workspaceName?.trim()
      ? workspaceName.trim()
      : `${firstName}'s Workspace`;
    const workspace = await createWorkspace({
      name: resolvedWorkspaceName,
      slug: generateSlug(resolvedWorkspaceName),
    });

    await addWorkspaceMember({
      workspaceId: workspace.id,
      userId: user.id,
      role: "owner",
      joinedAt: new Date(),
    });

    // Default "Company" team, required for OKR/initiative team-scoped CUDs,
    // with its owner as lead (as POST /api/workspaces).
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
        "[Email signup] Day-0 dashboard snapshot failed (non-fatal):",
        snapshotErr,
      );
    }

    // Generate tokens
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      workspaceId: workspace.id,
      sessionEpoch: user.sessionEpoch,
    });
    const refreshToken = generateRefreshToken();

    // Store hashed refresh token
    await db.insert(refreshTokens).values({
      userId: user.id,
      token: hashRefreshToken(refreshToken),
      expiresAt: getRefreshTokenExpiry(),
      sessionEpoch: user.sessionEpoch,
    });

    // Set session
    (req.session as any).userId = user.id;
    (req.session as any).email = user.email;
    (req.session as any).sessionEpoch = user.sessionEpoch;

    // Update last login
    await updateUserLastLogin(user.id);

    res.status(201).json({
      success: true,
      data: {
        user: sanitizeUser(user),
        // As login and /me give it: with the role and features the app reads
        // at once (the onboarding interview is the owner's; a feature that is
        // off is never called). The bare row has neither.
        workspace: (await getUserWorkspaces(user.id)).find((w) => w.id === workspace.id),
        accessToken,
        refreshToken,
      },
    });
  } catch (error: any) {
    console.error("Signup error:", error);
    res.status(500).json({
      success: false,
      error: "Failed to create account",
      details: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
});

/**
 * POST /api/auth/login
 * Authenticate user and return tokens
 */
router.post("/login", loginLimiter, loginEmailLimiter, async (req: Request, res: Response) => {
  try {
    const validation = loginSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        success: false,
        error: "Validation failed",
        details: validation.error.flatten().fieldErrors,
      });
    }

    const { password } = validation.data;
    const email = validation.data.email.toLowerCase().trim();

    // Find user
    const user = await getUserByEmail(email);
    if (!user) {
      return res.status(401).json({ success: false, error: "Invalid email or password" });
    }

    // Check password
    if (!user.passwordHash) {
      return res.status(401).json({
        success: false,
        error: "This account uses passwordless login. Please use magic link.",
      });
    }

    const isValid = await verifyPassword(password, user.passwordHash);
    if (!isValid) {
      return res.status(401).json({ success: false, error: "Invalid email or password" });
    }

    // Check account status
    if (user.status === "pending") {
      return res.status(403).json({ success: false, error: "Account is pending activation" });
    }
    if (user.status === "suspended") {
      return res.status(403).json({ success: false, error: "Account is suspended" });
    }
    if (user.status === "deleted") {
      return res.status(403).json({ success: false, error: "Account has been deleted" });
    }

    // Get user's workspaces
    const workspaces = await getUserWorkspaces(user.id);

    // Generate tokens
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      workspaceId: workspaces[0]?.id,
      sessionEpoch: user.sessionEpoch,
    });
    const refreshToken = generateRefreshToken();

    // Store hashed refresh token
    await db.insert(refreshTokens).values({
      userId: user.id,
      token: hashRefreshToken(refreshToken),
      expiresAt: getRefreshTokenExpiry(),
      sessionEpoch: user.sessionEpoch,
    });

    // Set session
    (req.session as any).userId = user.id;
    (req.session as any).email = user.email;
    (req.session as any).sessionEpoch = user.sessionEpoch;

    // Update last login
    await updateUserLastLogin(user.id);

    res.json({
      success: true,
      data: {
        user: sanitizeUser(user),
        workspaces,
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ success: false, error: "Failed to login" });
  }
});

/**
 * POST /api/auth/logout
 * Invalidate session and refresh token
 */
router.post("/logout", requireAuth, async (req: Request, res: Response) => {
  try {
    // Cookie-only clients can log out without sending a JSON body.
    const body = logoutSchema.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ success: false, error: "Invalid logout request" });
    const { refreshToken } = body.data;
    if (refreshToken) {
      await db.delete(refreshTokens).where(and(
        eq(refreshTokens.userId, req.user!.id),
        eq(refreshTokens.token, hashRefreshToken(refreshToken)),
      ));
    }

    await new Promise<void>((resolve, reject) => {
      req.session.destroy((err) => err ? reject(err) : resolve());
    });
    res.json({ success: true });
  } catch (error) {
    console.error("Logout error:", error);
    res.status(500).json({ success: false, error: "Failed to logout" });
  }
});

/**
 * POST /api/auth/refresh
 * Get new access token using refresh token
 */
router.post("/refresh", async (req: Request, res: Response) => {
  try {
    const { refreshToken: token } = req.body;

    if (!token) {
      return res.status(400).json({ success: false, error: "Refresh token required" });
    }

    // Find refresh token by hash
    const tokenHash = hashRefreshToken(token);
    const storedTokens = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.token, tokenHash))
      .limit(1);

    const storedToken = storedTokens[0];
    if (!storedToken) {
      return res.status(401).json({ success: false, error: "Invalid refresh token" });
    }

    // Check expiry
    if (new Date() > storedToken.expiresAt) {
      await db.delete(refreshTokens).where(eq(refreshTokens.id, storedToken.id));
      return res.status(401).json({ success: false, error: "Refresh token expired" });
    }

    // Get user
    const user = await getUser(storedToken.userId);
    if (!user) {
      return res.status(401).json({ success: false, error: "User not found" });
    }

    // Rotate: delete the old row first. A row already gone was ended or used
    // by a concurrent refresh; one from before endUserSessions last ran is
    // refused, and the epoch handed on is the row's, never a fresh read's.
    const rotated = await db
      .delete(refreshTokens)
      .where(eq(refreshTokens.id, storedToken.id))
      .returning({ id: refreshTokens.id });
    if (rotated.length === 0 || storedToken.sessionEpoch !== user.sessionEpoch) {
      return res.status(401).json({ success: false, error: "Invalid refresh token" });
    }

    // Get workspaces
    const workspaces = await getUserWorkspaces(user.id);

    // Generate new access token
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      workspaceId: workspaces[0]?.id,
      sessionEpoch: storedToken.sessionEpoch,
    });

    const newRefreshToken = generateRefreshToken();
    await db.insert(refreshTokens).values({
      userId: user.id,
      token: hashRefreshToken(newRefreshToken),
      expiresAt: getRefreshTokenExpiry(),
      sessionEpoch: storedToken.sessionEpoch,
    });

    res.json({ accessToken, refreshToken: newRefreshToken });
  } catch (error) {
    console.error("Refresh error:", error);
    res.status(500).json({ success: false, error: "Failed to refresh token" });
  }
});

/**
 * GET /api/auth/me
 * Get current authenticated user
 */
router.get("/me", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = await getUser(req.user!.id);
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const workspaces = await getUserWorkspaces(user.id);

    res.json({
      success: true,
      data: {
        user: sanitizeUser(user),
        workspaces,
      },
    });
  } catch (error) {
    console.error("Get me error:", error);
    res.status(500).json({ success: false, error: "Failed to get user" });
  }
});

/**
 * PATCH /api/auth/me
 * Update current user's profile
 */
router.patch("/me", requireAuth, async (req: Request, res: Response) => {
  try {
    const { fullName, jobTitle, avatarUrl, dashboardDefault, dashboardAttentionSlots } = req.body;

    const updates: any = {};
    if (fullName) updates.fullName = fullName;
    if (jobTitle !== undefined) updates.jobTitle = jobTitle || null;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;

    if (dashboardDefault !== undefined) {
      if (dashboardDefault !== null && dashboardDefault !== "strategy" && dashboardDefault !== "team") {
        return res.status(400).json({ success: false, error: "dashboardDefault must be 'strategy', 'team', or null" });
      }
      updates.dashboardDefault = dashboardDefault;
    }

    if (dashboardAttentionSlots !== undefined) {
      if (dashboardAttentionSlots === null) {
        updates.dashboardAttentionSlots = null;
      } else {
        if (typeof dashboardAttentionSlots !== "string" || dashboardAttentionSlots.length > 255) {
          return res.status(400).json({ success: false, error: "dashboardAttentionSlots must be a string up to 255 chars or null" });
        }
        const parts = dashboardAttentionSlots.split(",").map((s) => s.trim());
        if (parts.length !== 4) {
          return res.status(400).json({ success: false, error: "dashboardAttentionSlots must contain exactly 4 slot keys" });
        }
        const unknown = parts.find((k) => !(ATTENTION_SLOT_KEYS as readonly string[]).includes(k));
        if (unknown) {
          return res.status(400).json({ success: false, error: `dashboardAttentionSlots contains unknown slot key: ${unknown}` });
        }
        if (new Set(parts).size !== parts.length) {
          return res.status(400).json({ success: false, error: "dashboardAttentionSlots must not contain duplicates" });
        }
        updates.dashboardAttentionSlots = parts.join(",");
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: "No updates provided" });
    }

    const user = await getUser(req.user!.id);
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(users.id, req.user!.id));

    const updatedUser = await getUser(req.user!.id);
    res.json({ success: true, data: { user: sanitizeUser(updatedUser!) } });
  } catch (error) {
    console.error("Update me error:", error);
    res.status(500).json({ success: false, error: "Failed to update user" });
  }
});

/**
 * POST /api/auth/verify-email
 * Verify email using a token from the verification email
 */
router.post("/verify-email", tokenSubmitLimiter, async (req: Request, res: Response) => {
  try {
    const { token } = req.body;
    if (!token) {
      return res.status(400).json({ success: false, error: "Token is required" });
    }

    const links = await db
      .select()
      .from(magicLinks)
      .where(and(eq(magicLinks.token, token), eq(magicLinks.purpose, "email_verification")))
      .limit(1);

    const link = links[0];
    if (!link) {
      return res.status(400).json({ success: false, error: "Invalid or expired verification link" });
    }

    if (link.usedAt) {
      return res.status(400).json({ success: false, error: "This link has already been used" });
    }

    if (new Date() > link.expiresAt) {
      return res.status(400).json({ success: false, error: "Verification link has expired" });
    }

    // Mark user as verified
    await db
      .update(users)
      .set({ emailVerified: true, updatedAt: new Date() })
      .where(eq(users.email, link.email));

    // Mark link as used
    await db
      .update(magicLinks)
      .set({ usedAt: new Date() })
      .where(eq(magicLinks.id, link.id));

    res.json({ success: true });
  } catch (error) {
    console.error("Verify email error:", error);
    res.status(500).json({ success: false, error: "Failed to verify email" });
  }
});

/**
 * POST /api/auth/forgot-password
 * Send password reset email (always returns success to prevent email enumeration)
 */
router.post("/forgot-password", passwordResetLimiter, passwordResetEmailLimiter, async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, error: "Email is required" });
    }

    // Always return success to avoid leaking user existence
    res.json({ success: true });

    // Send email in background if user exists
    const user = await getUserByEmail(email);
    // An agent member never signs in (decision 0015): no reset link is made for it.
    if (user && user.kind !== "agent") {
      const resetToken = generateMagicLinkToken();
      await db.insert(magicLinks).values({
        email: user.email,
        token: resetToken,
        purpose: "password_reset",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
      });
      const resetUrl = `${APP_URL}/reset-password?token=${resetToken}`;
      sendEmail(
        user.email,
        `Reset your ${BRAND.name} password`,
        renderPasswordResetEmail({ userName: user.fullName, resetUrl }),
        { link: resetUrl },
      );
    }
  } catch (error) {
    console.error("Forgot password error:", error);
    // Still return success — error is logged server-side
  }
});

/**
 * POST /api/auth/reset-password
 * Reset password using a token from the reset email
 */
router.post("/reset-password", tokenSubmitLimiter, async (req: Request, res: Response) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) {
      return res.status(400).json({ success: false, error: "Token and new password are required" });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ success: false, error: "Password must be at least 8 characters" });
    }

    const links = await db
      .select()
      .from(magicLinks)
      .where(and(eq(magicLinks.token, token), eq(magicLinks.purpose, "password_reset")))
      .limit(1);

    const link = links[0];
    if (!link) {
      return res.status(400).json({ success: false, error: "Invalid or expired reset link" });
    }

    if (link.usedAt) {
      return res.status(400).json({ success: false, error: "This link has already been used" });
    }

    if (new Date() > link.expiresAt) {
      return res.status(400).json({ success: false, error: "Reset link has expired" });
    }

    // Hash new password and update user, then end every session the old
    // password opened.
    const passwordHash = await hashPassword(newPassword);
    const reset = await db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.email, link.email))
      .returning({ id: users.id });
    for (const u of reset) await endUserSessions(u.id);

    // Mark link as used
    await db
      .update(magicLinks)
      .set({ usedAt: new Date() })
      .where(eq(magicLinks.id, link.id));

    res.json({ success: true });
  } catch (error) {
    console.error("Reset password error:", error);
    res.status(500).json({ success: false, error: "Failed to reset password" });
  }
});

/**
 * POST /api/auth/change-password
 * Change password for the authenticated user (requires current password)
 */
router.post("/change-password", requireAuth, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, error: "Current password and new password are required" });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ success: false, error: "New password must be at least 8 characters" });
    }

    const userId = (req as any).user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, error: "Not authenticated" });
    }

    const user = await getUser(userId);
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (!user.passwordHash) {
      return res.status(400).json({ success: false, error: "This account uses passwordless login. Set a password via the forgot-password flow first." });
    }

    const isValid = await verifyPassword(currentPassword, user.passwordHash);
    if (!isValid) {
      return res.status(400).json({ success: false, error: "Current password is incorrect" });
    }

    // Every sign in the old password opened ends, this one too; the caller
    // gets a fresh pair in the answer, so only whoever made the change stays in.
    const passwordHash = await hashPassword(newPassword);
    const sessionEpoch = await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId));
      return endUserSessions(userId, tx);
    });
    const accessToken = generateAccessToken({ userId, email: user.email, sessionEpoch });
    const refreshToken = generateRefreshToken();
    await db.insert(refreshTokens).values({
      userId,
      token: hashRefreshToken(refreshToken),
      expiresAt: getRefreshTokenExpiry(),
      sessionEpoch,
    });
    if (req.session) {
      (req.session as any).userId = userId;
      (req.session as any).email = user.email;
      (req.session as any).sessionEpoch = sessionEpoch;
    }

    res.json({ success: true, data: { accessToken, refreshToken } });
  } catch (error) {
    console.error("Change password error:", error);
    res.status(500).json({ success: false, error: "Failed to change password" });
  }
});

export default router;
