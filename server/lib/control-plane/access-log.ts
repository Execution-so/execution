import { createAuditLog } from "../../storage";
import { logStrategyEvent } from "../strategy-graph/event-logger";

/** Who a control plane call came from: the REST request or the remote MCP context. */
export interface ControlPlaneCaller {
  workspaceId?: string;
  apiKeyId?: string;
  agentUserId?: string;
}

/** Audit log + strategy event for every control plane request (REST and remote MCP). */
export function logControlPlaneAccess(
  caller: ControlPlaneCaller,
  endpoint: string,
  metadata?: Record<string, unknown>
) {
  const workspaceId = caller.workspaceId!;
  const apiKeyId = caller.apiKeyId!;
  createAuditLog({
    workspaceId,
    userId: caller.agentUserId, // an agent member's key names the agent; a workspace key names no one
    action: `control_plane.${endpoint}`,
    entityType: "control_plane",
    metadata: { apiKeyId, ...metadata },
  }).catch(() => {});

  logStrategyEvent({
    workspaceId,
    eventType: "control_plane_query",
    source: "control_plane",
    payload: { endpoint, apiKeyId, ...metadata },
  }).catch(() => {});
}
