import type { Request, Response, NextFunction } from "express";
import { getWorkspace } from "../storage";

/**
 * Workspace-level Pace kill-switch middleware.
 *
 * Returns 403 with code "PACE_DISABLED" when the workspace's
 * `paceEnabled` flag is false. Mount on every Pace-touching endpoint
 * (chat, agent action proposals, proactive insight queries, etc.).
 *
 * Performance note: reuses `req.workspace` if a prior middleware in the
 * chain has already attached it (avoids N+1 fetches when stacked behind
 * `requireWorkspace` once that middleware starts caching the row).
 */
export async function requireWorkspacePaceEnabled(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  let ws = (req as any).workspace as
    | { id: string; paceEnabled: boolean }
    | undefined;

  if (!ws) {
    const workspaceIdHeader = req.headers["x-workspace-id"];
    const workspaceIdParam = (req.params as any)?.workspaceId;
    const workspaceId =
      typeof workspaceIdParam === "string" && workspaceIdParam
        ? workspaceIdParam
        : typeof workspaceIdHeader === "string" && workspaceIdHeader
          ? workspaceIdHeader
          : undefined;

    if (!workspaceId) {
      res.status(400).json({ success: false, error: "Missing x-workspace-id header" });
      return;
    }

    const fetched = await getWorkspace(workspaceId);
    if (!fetched) {
      res.status(404).json({ success: false, error: "Workspace not found" });
      return;
    }
    ws = fetched as { id: string; paceEnabled: boolean };
    (req as any).workspace = fetched;
  }

  if (!ws.paceEnabled) {
    res.status(403).json({
      success: false,
      error: "Pace is disabled for this workspace",
      code: "PACE_DISABLED",
    });
    return;
  }

  next();
}
