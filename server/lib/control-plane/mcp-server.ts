import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { krValueSchema } from "@shared/kr-value";
import { BRAND } from "@shared/brand";

const BASE_URL = process.env.GETVELOCITY_API_URL || "http://localhost:3000";
const API_KEY = process.env.GETVELOCITY_API_KEY || "";

async function callApi(path: string, options?: { method?: string; body?: unknown }) {
  const url = `${BASE_URL}/api/v1/control-plane${path}`;
  const resp = await fetch(url, {
    method: options?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`API error ${resp.status}: ${text}`);
  }

  return resp.json();
}

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "getvelocity",
    version: "1.0.0",
  });

  // Tool: Get strategic priorities
  server.tool(
    "getvelocity_priorities",
    "Get active OKRs ranked by urgency/priority. Returns key results sorted by priority score with status, progress, and achievement predictions.",
    { teamId: z.string().optional().describe("Optional team ID to filter by") },
    async ({ teamId }) => {
      const params = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
      const result = await callApi(`/priorities${params}`);
      return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
    }
  );

  // Tool: Check alignment
  server.tool(
    "getvelocity_alignment_check",
    "Check how well a proposed initiative aligns with current strategy. Returns an alignment score (0-100), related key results, potential conflicts, and a recommendation.",
    {
      description: z.string().describe("Description of the proposed initiative or work item"),
      teamId: z.string().optional().describe("Optional team ID to scope alignment check"),
    },
    async ({ description, teamId }) => {
      const params = new URLSearchParams({ description });
      if (teamId) params.set("teamId", teamId);
      const result = await callApi(`/alignment-check?${params.toString()}`);
      return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
    }
  );

  // Tool: Get capacity info
  server.tool(
    "getvelocity_capacity",
    `Get team capacity and utilization info including slack capacity, active initiative load, predicted slips, and recommendations. Only on ${BRAND.name} Cloud's paid plans.`,
    { teamId: z.string().optional().describe("Optional team ID to filter by") },
    async ({ teamId }) => {
      const params = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
      const result = await callApi(`/capacity${params}`).catch((err: Error) => {
        // Only Cloud's paid plans have this route: a free plan answers 403 and
        // a self-hosted server 404.
        throw /^API error 40[34]:/.test(err.message)
          ? new Error(`Capacity is part of ${BRAND.name} Cloud's paid plans. This server or plan does not have it.`)
          : err;
      });
      return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
    }
  );

  // Tool: Report progress
  server.tool(
    "getvelocity_report_progress",
    "Report progress on an initiative and optionally update key result metrics via check-ins.",
    {
      initiativeId: z.string().describe("The initiative ID to report progress for"),
      progressUpdate: z.string().optional().describe("Text description of progress"),
      metrics: z.array(z.object({
        keyResultId: z.string().describe("Key result ID to update"),
        currentValue: krValueSchema.describe("New current value for the key result"),
        note: z.string().optional().describe("Optional note for the check-in"),
      })).optional().describe("Optional KR metric updates"),
    },
    async ({ initiativeId, progressUpdate, metrics }) => {
      const result = await callApi("/report-progress", {
        method: "POST",
        body: { initiativeId, progressUpdate, metrics },
      });
      return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
    }
  );

  // Tool: Query strategic context
  server.tool(
    "getvelocity_context",
    "Query strategic context including strategy patterns, recent activity, document insights, and decisions. Optionally provide a natural language query to get a focused summary.",
    { query: z.string().optional().describe("Optional natural language query to focus the context") },
    async ({ query }) => {
      const params = query ? `?query=${encodeURIComponent(query)}` : "";
      const result = await callApi(`/context${params}`);
      return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
    }
  );

  return server;
}
