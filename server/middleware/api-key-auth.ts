import { Request, Response, NextFunction } from "express";
import { createHash } from "crypto";
import { getApiKeyByHash, updateApiKeyLastUsed, getWorkspace } from "../storage";
import { isTierFeatureEnabled, type SubscriptionTier } from "../lib/billing/tier-config";
import { activeAgentRole } from "../lib/agent-members/storage";
import { isWorkspaceLocked, TRIAL_ENDED_MESSAGE } from "../lib/billing/trial-manager";

declare global {
  namespace Express {
    interface Request {
      apiKeyId?: string;
      /** Set when the key belongs to an agent member (decision 0015): the agent is the actor. */
      agentUserId?: string;
    }
  }
}

/**
 * Middleware that authenticates requests via API key (Bearer gv_...).
 * Sets req.workspaceId and req.apiKeyId on success, and req.agentUserId for an agent member's key.
 * Also validates that the workspace has the controlPlaneApi feature enabled.
 */
export async function requireApiKey(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Missing Authorization header" });
    }

    const rawKey = authHeader.substring(7);

    // Validate format: gv_ + 64 hex chars
    if (!/^gv_[0-9a-f]{64}$/.test(rawKey)) {
      return res.status(401).json({ success: false, error: "Invalid API key format" });
    }

    // Hash and look up
    const keyHash = createHash("sha256").update(rawKey).digest("hex");
    const apiKey = await getApiKeyByHash(keyHash);

    if (!apiKey) {
      return res.status(401).json({ success: false, error: "Invalid API key" });
    }

    // Check if revoked
    if (apiKey.revokedAt) {
      return res.status(401).json({ success: false, error: "API key has been revoked" });
    }

    // Check if expired
    if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) {
      return res.status(401).json({ success: false, error: "API key has expired" });
    }

    // Verify workspace exists and has controlPlaneApi feature
    const workspace = await getWorkspace(apiKey.workspaceId);
    if (!workspace) {
      return res.status(401).json({ success: false, error: "Workspace not found" });
    }

    const tier = (workspace.subscriptionTier || "free") as SubscriptionTier;
    if (!isTierFeatureEnabled(tier, "controlPlaneApi")) {
      return res.status(403).json({
        success: false,
        error: "Control Plane API is not available on your plan",
        currentTier: tier,
      });
    }

    // An agent's key works only while the agent is an active member of the key's workspace.
    if (apiKey.agentUserId) {
      const role = await activeAgentRole(apiKey.workspaceId, apiKey.agentUserId);
      if (!role) {
        return res.status(401).json({ success: false, error: "Invalid API key" });
      }
      req.agentUserId = apiKey.agentUserId;
      // Agents are editors (spec D1); a members row promoted higher does not lift its key.
      req.workspaceRole = role === "viewer" ? "viewer" : "editor";
    }

    // A locked workspace's keys grant nothing (D8), MCP and control plane alike;
    // after the agent check, so a removed agent's key learns nothing about the workspace.
    if (isWorkspaceLocked(workspace)) {
      return req.baseUrl.startsWith("/mcp")
        ? res.status(402).json({ jsonrpc: "2.0", error: { code: -32001, message: TRIAL_ENDED_MESSAGE }, id: null })
        : res.status(402).json({ success: false, code: "TRIAL_ENDED", error: TRIAL_ENDED_MESSAGE });
    }

    // Attach to request
    req.workspaceId = apiKey.workspaceId;
    req.apiKeyId = apiKey.id;

    // Fire-and-forget last used update
    updateApiKeyLastUsed(apiKey.id).catch(() => {});

    next();
  } catch (error) {
    console.error("API key auth error:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}
