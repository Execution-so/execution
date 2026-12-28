import { Router, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireApiKey } from "../middleware/api-key-auth";
import { controlPlaneRateLimiter } from "../lib/control-plane/rate-limiter";
import { getWorkspace } from "../storage";
import type { SubscriptionTier } from "../lib/billing/tier-config";
import { createRemoteMcpServer } from "../lib/mcp/remote-server";

/**
 * Remote MCP over Streamable HTTP (decision 0015, spec D3), mounted at /mcp.
 * Stateless: a new server and transport per request, built for the caller's key.
 */
const router = Router();

router.post("/", requireApiKey, controlPlaneRateLimiter, async (req: Request, res: Response) => {
  // Only a body express.json parsed (and size-limited): for any other type that merely contains
  // "application/json" the SDK would read the raw stream itself, batch and size unchecked.
  if (!req.is("application/json")) {
    return res.status(415).json({ jsonrpc: "2.0", error: { code: -32000, message: "Content-Type must be application/json" }, id: null });
  }
  // The rate limit counts requests, and the SDK runs every message of a batch, so a batch would
  // carry any number of calls past it. MCP dropped batching in its 2025-06-18 revision.
  if (Array.isArray(req.body)) {
    return res.status(400).json({ jsonrpc: "2.0", error: { code: -32600, message: "Batch requests are not supported" }, id: null });
  }
  try {
    const workspace = await getWorkspace(req.workspaceId!);
    const server = createRemoteMcpServer({
      workspaceId: req.workspaceId!,
      apiKeyId: req.apiKeyId!,
      agentUserId: req.agentUserId,
      tier: (workspace?.subscriptionTier || "free") as SubscriptionTier,
      paceEnabled: workspace?.paceEnabled ?? false,
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("[MCP] request error:", error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  }
});

// Stateless: no stream to open and no session to end.
router.all("/", (_req, res) => {
  res.set("Allow", "POST").status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
});

export default router;
