/** Wire types for /api/workspaces/:workspaceId/agents (decision 0015, plan PR 3). */

export interface AgentMemberDto {
  userId: string;
  name: string;
  teamId: string | null;
  teamName: string | null;
  sponsorName: string | null;
  /** ISO time the agent's key last reached the server, or null. */
  lastUsedAt: string | null;
  addedAt: string;
}

export interface AgentMemberList {
  items: AgentMemberDto[];
  total: number;
}

/** A new key, shown once: on create and on regenerate. */
export interface AgentMemberKey {
  agentUserId: string;
  rawKey: string;
  connectLine: string;
}

/** The 403 body when the tier's agent limit is reached. */
export interface AgentLimitRefusal {
  success: false;
  error: string;
  code: "agent_limit";
  limit: number;
}

export const AGENT_NAME_MAX = 100;
/** The 403's error text; the client tells the limit apart by it, since apiRequest keeps only the status and error. */
export const AGENT_LIMIT_ERROR = "Agent member limit reached";
/** The 409's error text: the name is Pace's or a person's in the workspace, so its proposals would read as theirs. */
export const AGENT_NAME_TAKEN_ERROR = "That name belongs to Pace or a member";

export const connectLine = (appUrl: string, rawKey: string) =>
  `claude mcp add --transport http execution ${appUrl.replace(/\/+$/, "")}/mcp --header "Authorization: Bearer ${rawKey}"`;
