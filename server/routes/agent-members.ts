import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { AGENT_LIMIT_ERROR, AGENT_NAME_MAX, AGENT_NAME_TAKEN_ERROR, connectLine, type AgentLimitRefusal, type AgentMemberKey } from "@shared/agent-members";
import { requireAuth, requireWorkspace, requireAdmin } from "../middleware/auth";
import {
  AgentMemberLimitError,
  AgentMemberNotFoundError,
  AgentNameTakenError,
  createAgentMember,
  listAgentMembers,
  regenerateAgentKey,
  removeAgentMember,
} from "../lib/agent-members/storage";

/**
 * Agent members in Settings (decision 0015, plan PR 3): owners and admins list,
 * add, re-key and remove them. A key is returned once, with its connect line.
 */
const router = Router();
const guard = [requireAuth, requireWorkspace, requireAdmin];

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const createBody = z.object({
  // One line: the name goes into notice titles and email subjects.
  name: z.string().trim().min(1).max(AGENT_NAME_MAX).regex(/^[^\x00-\x1f\x7f]*$/),
  teamId: z.string().min(1).max(36),
});

// The line carries the key, so it names this server: never the Cloud host as a fallback (trust proxy is on).
const appUrl = (req: Request) => process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
const keyResult = (req: Request, agentUserId: string, rawKey: string): AgentMemberKey => ({ agentUserId, rawKey, connectLine: connectLine(appUrl(req), rawKey) });
const notFound = (res: Response, what = "Agent not found") => res.status(404).json({ success: false, error: what });

router.get("/:workspaceId/agents", ...guard, async (req: Request, res: Response) => {
  const query = listQuery.safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, error: "Invalid query" });
  try {
    res.json({ success: true, data: await listAgentMembers(req.workspaceId!, query.data.limit, query.data.offset) });
  } catch (error) {
    console.error("[agent-members] list failed:", error);
    res.status(500).json({ success: false, error: "Failed to list agents" });
  }
});

router.post("/:workspaceId/agents", ...guard, async (req: Request, res: Response) => {
  const body = createBody.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Give the agent a name and a team" });
  try {
    const created = await createAgentMember(req.workspaceId!, { ...body.data, sponsorUserId: req.user!.id });
    res.status(201).json({ success: true, data: keyResult(req, created.agentUserId, created.rawKey) });
  } catch (error) {
    if (error instanceof AgentMemberLimitError) {
      return res
        .status(403)
        .json({ success: false, error: AGENT_LIMIT_ERROR, code: "agent_limit", limit: error.limit } satisfies AgentLimitRefusal);
    }
    if (error instanceof AgentNameTakenError) return res.status(409).json({ success: false, error: AGENT_NAME_TAKEN_ERROR });
    // The team is the only thing createAgentMember looks up by id.
    if (error instanceof AgentMemberNotFoundError) return notFound(res, "Team not found");
    console.error("[agent-members] create failed:", error);
    res.status(500).json({ success: false, error: "Failed to add the agent" });
  }
});

router.post("/:workspaceId/agents/:agentUserId/regenerate-key", ...guard, async (req: Request, res: Response) => {
  const agentUserId = req.params.agentUserId as string;
  try {
    const key = await regenerateAgentKey(req.workspaceId!, agentUserId, req.user!.id);
    res.json({ success: true, data: keyResult(req, agentUserId, key.rawKey) });
  } catch (error) {
    if (error instanceof AgentMemberNotFoundError) return notFound(res);
    console.error("[agent-members] regenerate failed:", error);
    res.status(500).json({ success: false, error: "Failed to make a new key" });
  }
});

router.delete("/:workspaceId/agents/:agentUserId", ...guard, async (req: Request, res: Response) => {
  try {
    await removeAgentMember(req.workspaceId!, req.params.agentUserId as string, req.user!.id);
    res.json({ success: true, data: null });
  } catch (error) {
    if (error instanceof AgentMemberNotFoundError) return notFound(res);
    console.error("[agent-members] remove failed:", error);
    res.status(500).json({ success: false, error: "Failed to remove the agent" });
  }
});

export default router;
