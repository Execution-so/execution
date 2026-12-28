import { Request, Response, NextFunction } from "express";
import { verifyAccessToken, type JWTPayload } from "../lib/auth";
import { getUser, getWorkspaceMemberWithTrial, getTeam, getUserTeamRole } from "../storage";
import { isWorkspaceLocked, recoverMissedTrial, TRIAL_ENDED_MESSAGE } from "../lib/billing/trial-manager";

// Extend Express Request type to include user
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        fullName: string;
        jobTitle: string | null;
        status: string;
        isSystemAdmin: boolean;
      };
      workspaceId?: string;
      workspaceRole?: "owner" | "admin" | "editor" | "viewer";
      teamId?: string;
      teamRole?: "lead" | "editor" | "viewer" | null;
    }
  }
}

// ============================================================================
// AUTHENTICATION MIDDLEWARE
// ============================================================================

function sessionIsCurrent(payload: JWTPayload, user: { sessionEpoch: number }): boolean {
  return (payload.sessionEpoch ?? 0) === user.sessionEpoch;
}

/**
 * Requires a valid JWT token in Authorization header or session
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    // Check for JWT in Authorization header
    const authHeader = req.headers.authorization;
    let payload: JWTPayload | null = null;

    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      payload = verifyAccessToken(token);
    }

    // Fall back to session
    if (!payload && req.session && (req.session as any).userId) {
      payload = {
        userId: (req.session as any).userId,
        email: (req.session as any).email,
        sessionEpoch: (req.session as any).sessionEpoch,
      };
    }

    if (!payload) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    // Get user from database
    const user = await getUser(payload.userId);
    if (!user) {
      return res.status(401).json({ success: false, error: "User not found" });
    }

    // Issued before endUserSessions last ran for this user.
    if (!sessionIsCurrent(payload, user)) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    if (user.status === "suspended" || user.status === "deleted") {
      return res.status(403).json({ success: false, error: "Account is suspended or deleted" });
    }

    if (user.status === "pending") {
      return res.status(403).json({ success: false, error: "Account is pending activation" });
    }

    // Attach user to request
    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      jobTitle: user.jobTitle ?? null,
      status: user.status,
      isSystemAdmin: user.isSystemAdmin,
    };

    next();
  } catch (error) {
    console.error("Auth middleware error:", error);
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
}

/**
 * Optional auth - doesn't fail if not authenticated
 */
export async function optionalAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    let payload: JWTPayload | null = null;

    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      payload = verifyAccessToken(token);
    }

    if (!payload && req.session && (req.session as any).userId) {
      payload = {
        userId: (req.session as any).userId,
        email: (req.session as any).email,
        sessionEpoch: (req.session as any).sessionEpoch,
      };
    }

    if (payload) {
      const user = await getUser(payload.userId);
      if (user && user.status !== "suspended" && user.status !== "deleted" && sessionIsCurrent(payload, user)) {
        req.user = {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          jobTitle: user.jobTitle ?? null,
          status: user.status,
          isSystemAdmin: user.isSystemAdmin,
        };
      }
    }

    next();
  } catch (error) {
    // Don't fail, just continue without user
    next();
  }
}

// ============================================================================
// WORKSPACE MIDDLEWARE
// ============================================================================

// A locked workspace (trial ended unpaid, decision 0016) reads, asks for a
// plan, and still cuts access: remove a member or an agent, revoke a key or a
// public share link, disconnect an integration, forget a memory, delete the
// workspace (owner). Every other write is refused.
// Each route keeps its own role check.
const LOCKED_ALLOWLIST: ReadonlyArray<{ method: string; path: RegExp }> = [
  // Read-only projection. The request body keeps selected initiative IDs out of URLs.
  { method: "POST", path: /^\/api\/workspaces\/[^/]+\/roadmaps\/workspace\/review$/ },
  { method: "POST", path: /^\/api\/workspaces\/[^/]+\/billing\/(upgrade-request|subscribe|portal)$/ },
  { method: "DELETE", path: /^\/api\/workspaces\/[^/]+\/(members|agents|api-keys|integrations|pace-memory)\/[^/]+$/ },
  { method: "POST", path: /^\/api\/workspaces\/[^/]+\/pace-memory\/[^/]+\/forget$/ },
  { method: "DELETE", path: /^\/api\/workspaces\/[^/]+\/roadmaps\/[^/]+\/share$/ },
  { method: "DELETE", path: /^\/api\/workspaces\/[^/]+\/github\/pull-requests\/shares\/[^/]+$/ },
  // The owner deletes a workspace whose plan ended: "cancel the plan first" must lead somewhere (D17).
  { method: "DELETE", path: /^\/api\/admin\/workspace\/[^/]+$/ },
];

function allowedWhileLocked(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return true;
  const path = req.originalUrl.split("?")[0].replace(/\/+$/, "");
  return LOCKED_ALLOWLIST.some((a) => a.method === req.method && a.path.test(path));
}

/** The one refusal for a locked workspace; the client toasts `error` as is. */
export function refuseLocked(res: Response) {
  return res.status(402).json({ success: false, code: "TRIAL_ENDED", error: TRIAL_ENDED_MESSAGE });
}

/**
 * Requires workspace membership
 * Must be used after requireAuth
 * Workspace ID comes from :workspaceId param or header
 */
export async function requireWorkspace(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const workspaceIdParam = req.params.workspaceId;
    const workspaceIdHeader = req.headers["x-workspace-id"];

    const workspaceId: string | undefined =
      typeof workspaceIdParam === "string" ? workspaceIdParam :
      typeof workspaceIdHeader === "string" ? workspaceIdHeader :
      undefined;

    if (!workspaceId) {
      return res.status(400).json({ success: false, error: "Workspace ID required" });
    }

    const row = await getWorkspaceMemberWithTrial(workspaceId, req.user.id);
    if (!row) {
      return res.status(403).json({ success: false, error: "Not a member of this workspace" });
    }

    req.workspaceId = workspaceId;
    req.workspaceRole = row.member.role as "owner" | "admin" | "editor" | "viewer";

    // After the membership check, so a non-member never learns a workspace is locked.
    if (isWorkspaceLocked(row)) {
      const url = (req.originalUrl || "").split("?")[0];
      const canRecover =
        row.member.role === "owner" &&
        req.method !== "DELETE" &&
        !url.includes("/billing/");
      const recovered =
        canRecover && (await recoverMissedTrial(workspaceId, req.user.id, row));
      if (!recovered && !allowedWhileLocked(req)) {
        return refuseLocked(res);
      }
    }

    next();
  } catch (error) {
    console.error("Workspace middleware error:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * Requires owner or admin role in workspace
 */
export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!req.workspaceRole) {
    return res.status(403).json({ success: false, error: "Workspace access required" });
  }

  if (req.workspaceRole !== "owner" && req.workspaceRole !== "admin") {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }

  next();
}

/**
 * Requires owner role in workspace
 */
export function requireOwner(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!req.workspaceRole) {
    return res.status(403).json({ success: false, error: "Workspace access required" });
  }

  if (req.workspaceRole !== "owner") {
    return res.status(403).json({ success: false, error: "Owner access required" });
  }

  next();
}

/**
 * Requires at least editor role (owner, admin, or editor)
 */
export function requireEditor(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!req.workspaceRole) {
    return res.status(403).json({ success: false, error: "Workspace access required" });
  }

  if (req.workspaceRole === "viewer") {
    return res.status(403).json({ success: false, error: "Editor access required" });
  }

  next();
}

// ============================================================================
// TEAM MIDDLEWARE
// ============================================================================

/**
 * Resolves team context from params or header.
 * Sets req.teamId and req.teamRole. Workspace owners/admins get implicit "lead".
 * Passes through if no team is specified.
 */
export async function resolveTeam(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const teamIdParam = req.params.teamId;
    const teamIdHeader = req.headers["x-team-id"];
    const teamId: string | undefined =
      typeof teamIdParam === "string" ? teamIdParam :
      typeof teamIdHeader === "string" ? teamIdHeader :
      undefined;

    if (!teamId) {
      return next();
    }

    // Another workspace's team reads as a missing one.
    const team = await getTeam(teamId);
    if (!team || team.workspaceId !== req.workspaceId) {
      return res.status(404).json({ success: false, error: "Team not found" });
    }

    req.teamId = teamId;

    // Workspace owners/admins get implicit "lead" role
    if (req.workspaceRole === "owner" || req.workspaceRole === "admin") {
      req.teamRole = "lead";
      return next();
    }

    // Check user's team role
    if (req.user) {
      const teamRole = await getUserTeamRole(req.user.id, teamId);
      req.teamRole = teamRole?.role ?? null;
    }

    next();
  } catch (error) {
    console.error("Resolve team middleware error:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * Requires team editor or higher (lead/editor), or workspace owner/admin.
 */
export function requireTeamEditor(
  req: Request,
  res: Response,
  next: NextFunction
) {
  // Workspace owners/admins bypass
  if (req.workspaceRole === "owner" || req.workspaceRole === "admin") {
    return next();
  }

  // If no team context, fall back to workspace editor check
  if (!req.teamId) {
    if (req.workspaceRole === "viewer") {
      return res.status(403).json({ success: false, error: "Editor access required" });
    }
    return next();
  }

  // Check team role
  if (!req.teamRole || req.teamRole === "viewer") {
    return res.status(403).json({ success: false, error: "Team editor access required" });
  }

  next();
}

/**
 * Requires system admin flag on the user.
 * Must be used after requireAuth.
 */
export function requireSystemAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!req.user?.isSystemAdmin) {
    return res.status(403).json({ success: false, error: "System admin access required" });
  }
  next();
}

/**
 * Requires team lead role, or workspace owner/admin.
 */
export function requireTeamLead(
  req: Request,
  res: Response,
  next: NextFunction
) {
  // Workspace owners/admins bypass
  if (req.workspaceRole === "owner" || req.workspaceRole === "admin") {
    return next();
  }

  if (!req.teamRole || req.teamRole !== "lead") {
    return res.status(403).json({ success: false, error: "Team lead access required" });
  }

  next();
}
