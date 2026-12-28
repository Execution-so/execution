/**
 * The remote MCP server at POST /mcp (decision 0015, spec D3 and D4). One is
 * built per request for the caller's key. Tools call server/lib directly.
 *
 * Every key gets the read tools and report progress. An agent member's key
 * also gets its task tools; where approvals exist (`agentActions`, and Pace on,
 * which the approve route needs) its check-ins and progress reports become
 * proposals a person approves. The stdio server
 * (`server/lib/control-plane/mcp-server.ts`) stays for local use.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { krValueSchema } from "@shared/kr-value";
import { BRAND } from "@shared/brand";
import { TASK_STATUSES } from "@shared/tasks";
import { auditLogs, initiativeKrLinks, keyResults } from "@shared/schema";
import { db } from "../../db";
import { getInitiativeInWorkspace } from "../../storage-scoped";
import { addEditionMcpTools } from "../../edition";
import { isTierFeatureEnabled, type SubscriptionTier } from "../billing/tier-config";
import { getStrategicPriorities } from "../control-plane/priorities";
import { checkAlignment } from "../control-plane/alignment-check";
import { reportProgress } from "../control-plane/progress-reporter";
import { queryContext } from "../control-plane/context-query";
import { logControlPlaneAccess } from "../control-plane/access-log";
import { checkTokenBudget } from "../billing/token-tracker";
import { isAiConfigured } from "../ai/provider";
import { AgentRemovedError, activeAgentRole } from "../agent-members/storage";
import { proposeAgentCheckin } from "../agent-members/proposals";
import {
  NotFoundError,
  addTaskCommentInWorkspace,
  getTaskByKeyInWorkspace,
  listTasksInWorkspace,
  updateTaskInWorkspace,
} from "../tasks/storage";
import { guarded, json, toolError } from "./tool-result";

export interface RemoteMcpContext {
  workspaceId: string;
  apiKeyId: string;
  tier: SubscriptionTier;
  /** The workspace's Pace switch: approving a proposal needs it on. */
  paceEnabled: boolean;
  /** Set for an agent member's key: the agent is the actor. */
  agentUserId?: string;
}

const TASK_NOT_FOUND = "Task not found, or not assigned to you.";
const REMOVED = "This agent can no longer make changes in this workspace.";

export function createRemoteMcpServer(ctx: RemoteMcpContext): McpServer {
  const server = new McpServer({ name: BRAND.name.toLowerCase(), version: "1.0.0" });
  const { workspaceId, agentUserId } = ctx;
  const log = (endpoint: string, metadata?: Record<string, unknown>) => logControlPlaneAccess(ctx, endpoint, { via: "mcp", ...metadata });
  // isTierFeatureEnabled, not tierIncludes: a self-hosted server runs every workspace as Free (R5).
  const proposals = !!agentUserId && ctx.paceEnabled && isTierFeatureEnabled(ctx.tier, "agentActions");

  // ---- Read tools, every key ----

  server.registerTool(
    "get_priorities",
    {
      description: "Active Key Results ranked by urgency, with status, progress and achievement predictions.",
      inputSchema: { teamId: z.string().optional().describe("Only this team's Key Results") },
    },
    guarded("get_priorities", async ({ teamId }) => {
      log("priorities", { teamId });
      return json(await getStrategicPriorities(workspaceId, { teamId }));
    }),
  );

  server.registerTool(
    "check_alignment",
    {
      description: "How well a proposed piece of work fits the current strategy: a score from 0 to 100, related Key Results, conflicts and a recommendation.",
      inputSchema: {
        description: z.string().min(1).max(5000).describe("The proposed initiative or work item"),
        teamId: z.string().optional().describe("Only this team's strategy"),
      },
    },
    guarded("check_alignment", async ({ description, teamId }) => {
      log("alignment_check", { teamId });
      if (!(await checkTokenBudget(workspaceId)).allowed) return toolError("This workspace has used its AI allowance for the month.");
      if (!(await isAiConfigured(workspaceId))) return toolError("No AI key is configured for this workspace.");
      return json(await checkAlignment(workspaceId, description, teamId));
    }),
  );

  server.registerTool(
    "get_context",
    {
      description: "Strategic context: strategy patterns, recent activity, document insights and decisions. A query focuses it.",
      inputSchema: { query: z.string().max(2000).optional().describe("What to focus the context on") },
    },
    guarded("get_context", async ({ query }) => {
      log("context", { query });
      return json(await queryContext(workspaceId, query));
    }),
  );

  const metrics = z
    .array(
      z.object({
        keyResultId: z.string().min(1),
        currentValue: krValueSchema.describe("New current value for the Key Result"),
        note: z.string().max(2000).optional(),
      }),
    )
    .max(20);

  if (!agentUserId) {
    server.registerTool(
      "report_progress",
      {
        description: "Report progress on an initiative and record check-ins on the Key Results linked to it.",
        inputSchema: {
          initiativeId: z.string().min(1),
          progressUpdate: z.string().max(5000).optional(),
          metrics: metrics.optional(),
        },
      },
      guarded("report_progress", async (input) => {
        log("report_progress", { initiativeId: input.initiativeId });
        const result = await reportProgress(workspaceId, input);
        return result ? json(result) : toolError("Initiative not found.");
      }),
    );
  }

  addEditionMcpTools(server, ctx);

  if (!agentUserId) return server;

  // ---- Agent member tools ----

  // The key was checked when the request came in; each write checks again, so an agent removed or demoted mid-request stops.
  const canWrite = async () => {
    const role = await activeAgentRole(workspaceId, agentUserId);
    return !!role && role !== "viewer";
  };
  // A task deleted or reassigned under the lock answers as not found; an agent removed or demoted meanwhile, as removed.
  const refused = (err: unknown) => {
    if (err instanceof NotFoundError) return toolError(TASK_NOT_FOUND);
    if (err instanceof AgentRemovedError) return toolError(REMOVED);
    throw err;
  };

  server.registerTool(
    "list_my_tasks",
    {
      description: "Tasks assigned to you, by priority.",
      inputSchema: {
        status: z.array(z.enum(TASK_STATUSES)).min(1).optional().describe("Only these statuses"),
        limit: z.number().int().min(1).max(100).default(50),
        offset: z.number().int().min(0).default(0),
      },
    },
    guarded("list_my_tasks", async ({ status, limit, offset }) =>
      json(await listTasksInWorkspace(workspaceId, { assigneeId: agentUserId, status, limit, offset })),
    ),
  );

  server.registerTool(
    "get_task",
    {
      description: "One task by its key (for example ENG-12), with its initiative and the Key Results that initiative moves.",
      inputSchema: { key: z.string().min(1).max(20) },
    },
    guarded("get_task", async ({ key }) => {
      const task = await getTaskByKeyInWorkspace(workspaceId, key);
      if (!task) return toolError("Task not found.");
      // The task's initiative is in this workspace, and so is every Key Result linked to it.
      const linked = task.initiativeId
        ? await db
            .select({ id: keyResults.id, title: keyResults.title, currentValue: keyResults.currentValue, target: keyResults.target, unit: keyResults.unit })
            .from(initiativeKrLinks)
            .innerJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
            .where(eq(initiativeKrLinks.initiativeId, task.initiativeId))
        : [];
      return json({ ...task, keyResults: linked });
    }),
  );

  server.registerTool(
    "update_task",
    {
      description: "Change the status or description of a task assigned to you.",
      inputSchema: {
        key: z.string().min(1).max(20),
        status: z.enum(TASK_STATUSES).optional(),
        description: z.string().max(20000).optional(),
      },
    },
    guarded("update_task", async ({ key, status, description }) => {
      if (status === undefined && description === undefined) return toolError("Give a status or a description.");
      const task = await getTaskByKeyInWorkspace(workspaceId, key);
      if (!task) return toolError(TASK_NOT_FOUND);
      const result = await updateTaskInWorkspace(task.id, workspaceId, { status, description }, {
        userId: agentUserId,
        audit: (tx, { before, after }) => {
          const statusChanged = before.status !== after.status;
          return tx.insert(auditLogs).values({
            workspaceId,
            userId: agentUserId,
            action: statusChanged ? "task.status_changed" : "task.updated",
            entityType: "task",
            entityId: task.id,
            metadata: {
              key: task.key,
              via: "mcp",
              ...(statusChanged && { from: before.status, to: after.status }),
              ...(description !== undefined && { descriptionChanged: true }),
            },
          });
        },
      }).catch(refused);
      if (!result) return toolError(TASK_NOT_FOUND);
      if ("isError" in result) return result;
      return json(result.after);
    }),
  );

  server.registerTool(
    "comment_on_task",
    {
      description: "Add a comment to a task assigned to you.",
      inputSchema: { key: z.string().min(1).max(20), body: z.string().min(1).max(10000) },
    },
    guarded("comment_on_task", async ({ key, body }) => {
      const task = await getTaskByKeyInWorkspace(workspaceId, key);
      if (!task) return toolError(TASK_NOT_FOUND);
      const comment = await addTaskCommentInWorkspace(task.id, workspaceId, agentUserId, body, {
        userId: agentUserId,
        audit: (tx, row) =>
          tx.insert(auditLogs).values({
            workspaceId,
            userId: agentUserId,
            action: "task.commented",
            entityType: "task",
            entityId: task.id,
            metadata: { key: task.key, commentId: row.id, via: "mcp" },
          }),
      }).catch(refused);
      if ("isError" in comment) return comment;
      return json(comment);
    }),
  );

  // Free and self-host agents work tasks only (R5): approvals are paid.
  if (!proposals) return server;

  server.registerTool(
    "propose_checkin",
    {
      description:
        "Propose a new value for a Key Result. A person approves it before it is recorded. A second proposal for the same Key Result updates your pending one.",
      inputSchema: {
        keyResultId: z.string().min(1),
        currentValue: krValueSchema,
        note: z.string().max(2000).optional(),
      },
    },
    guarded("propose_checkin", async (input) => {
      if (!(await canWrite())) return toolError(REMOVED);
      const proposed = await proposeAgentCheckin(workspaceId, agentUserId, input);
      if (!proposed) return toolError("Key Result not found.");
      log("propose_checkin", { keyResultId: input.keyResultId, agentActionId: proposed.agentActionId });
      return json({ status: "proposed", ...proposed, message: "Proposed. A person approves it before it is recorded." });
    }),
  );

  server.registerTool(
    "report_progress",
    {
      description:
        "Report progress on an initiative. Each metric becomes a check-in proposal on a Key Result linked to it, which a person approves.",
      inputSchema: {
        initiativeId: z.string().min(1),
        progressUpdate: z.string().max(5000).optional(),
        metrics: metrics.min(1),
      },
    },
    guarded("report_progress", async ({ initiativeId, progressUpdate, metrics }) => {
      if (!(await canWrite())) return toolError(REMOVED);
      if (!(await getInitiativeInWorkspace(initiativeId, workspaceId))) return toolError("Initiative not found.");
      const linked = new Set(
        (await db.select({ id: initiativeKrLinks.keyResultId }).from(initiativeKrLinks).where(eq(initiativeKrLinks.initiativeId, initiativeId))).map(
          (l) => l.id,
        ),
      );
      // The last value given for a Key Result wins; one proposal per Key Result.
      const latest = new Map(metrics.filter((m) => linked.has(m.keyResultId)).map((m) => [m.keyResultId, m]));
      const proposed: string[] = [];
      for (const m of Array.from(latest.values())) {
        if (!(await canWrite())) break;
        const p = await proposeAgentCheckin(workspaceId, agentUserId, { keyResultId: m.keyResultId, currentValue: m.currentValue, note: m.note ?? progressUpdate });
        if (p) proposed.push(p.agentActionId);
      }
      log("report_progress", { initiativeId, proposed: proposed.length });
      const skipped = metrics.filter((m) => !linked.has(m.keyResultId)).length;
      return json({
        proposed,
        message:
          `Proposed ${proposed.length} check-in(s); a person approves each before it is recorded.` +
          (skipped > 0 ? ` Skipped ${skipped} metric(s) whose Key Result is not linked to this initiative.` : ""),
      });
    }),
  );

  return server;
}
