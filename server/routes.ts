import type { Express } from "express";
import { type Server } from "http";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "./db";

// Route imports
import authRoutes from "./routes/auth";
import userRoutes from "./routes/users";
import githubAuthRoutes from "./routes/github-auth";
import googleAuthRoutes from "./routes/google-auth";
import workspaceRoutes from "./routes/workspaces";
import workspacesPaceRouter from "./routes/workspaces-pace";
import workspacesModelPolicyRouter from "./routes/workspaces-model-policy";
import dashboardRoutes from "./routes/dashboard";
import planRoutes from "./routes/plans";
import initiativeRoutes from "./routes/initiatives";
import taskRoutes from "./routes/tasks";
import roadmapRoutes from "./routes/roadmaps";
import initiativeAssigneesRoutes from "./routes/initiative-assignees";
import initiativeDependenciesRoutes from "./routes/initiative-dependencies";
import pulseRoutes from "./routes/pulse";
import paceChatStreamRoutes from "./routes/pulse-chat-stream";
import onboardingRoutes from "./routes/onboarding";
import notificationRoutes from "./routes/notifications";
import teamRoutes from "./routes/teams";
import adminRoutes from "./routes/admin";
import systemAdminRoutes from "./routes/system-admin";
import strategyGraphRoutes from "./routes/strategy-graph";
import integrationRoutes, { oauthCallbackRouter } from "./routes/integrations";
import { registerEditionRoutes } from "./edition";
import { readBuildInfo, startedAt } from "./lib/build-info";
import privacyAuditRoutes from "./routes/privacy-audit";
import githubAppRoutes, { githubCallbackRouter } from "./routes/github-app";
import githubWebhookRoutes from "./routes/github-webhook";
import controlPlaneRoutes from "./routes/control-plane";
import agentMemberRoutes from "./routes/agent-members";
import mcpRoutes from "./routes/mcp";
import apiKeyRoutes from "./routes/api-keys";
import sharedReportRoutes from "./routes/shared-reports";
import sharedRoadmapRoutes from "./routes/shared-roadmaps";
import integrationLogoRoutes from "./routes/integration-logos";

const PgStore = connectPgSimple(session);

function requireSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_SECRET environment variable is required and must be at least 32 characters"
    );
  }
  return secret;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // ============================================================================
  // SESSION MIDDLEWARE
  // ============================================================================

  app.use(
    session({
      store: new PgStore({
        pool: pool,
        tableName: "sessions",
        createTableIfMissing: true,
      }),
      secret: requireSessionSecret(),
      resave: false,
      saveUninitialized: false,
      cookie: {
        // "auto": Secure on an HTTPS request (trust proxy is on, so Railway's
        // and any reverse proxy's X-Forwarded-Proto counts), plain on HTTP. A
        // fixed `true` sets no cookie at all on a self-hosted install reached
        // over plain HTTP, which breaks the OAuth sign-in state round trip.
        secure: "auto",
        httpOnly: true,
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
        sameSite: "lax",
      },
    })
  );

  // ============================================================================
  // API ROUTES
  // ============================================================================

  // Health check. Also Railway's healthcheckPath, so it must stay 200 and cheap.
  // The build fields let a deploy be verified from outside the Railway dashboard.
  app.get("/api/health", (req, res) => {
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      startedAt,
      ...readBuildInfo(),
    });
  });

  // Auth routes
  app.use("/api/auth", authRoutes);
  app.use("/api/auth", githubAuthRoutes);
  app.use("/api/auth", googleAuthRoutes);

  // User preferences (v2 redesign)
  app.use("/api/users", userRoutes);

  // Workspace routes
  app.use("/api/workspaces", workspaceRoutes);
  app.use("/api/workspaces", agentMemberRoutes);
  // Workspace Pace toggle (PATCH /:workspaceId/pace-enabled, owner/admin only)
  app.use("/api/workspaces", workspacesPaceRouter);
  // BYOK model key + model policy (admin only; the key is write-only)
  app.use("/api/workspaces", workspacesModelPolicyRouter);

  // Dashboard v3 + Pace-presence routes (setup-state, pace-nudges,
  // activity-heatmap, strategy-commits, pace-narrative REST + SSE).
  app.use("/api/workspaces", dashboardRoutes);

  // Team routes (nested under workspaces)
  app.use("/api/workspaces/:workspaceId/teams", teamRoutes);

  // Plan routes (nested under workspaces)
  app.use("/api/workspaces/:workspaceId/plans", planRoutes);

  // Initiative routes
  app.use("/api/workspaces/:workspaceId/initiatives", initiativeRoutes);
  app.use("/api/workspaces/:workspaceId/roadmaps", roadmapRoutes);

  // Built-in tracker: /tasks... and /cycles...
  app.use("/api/workspaces/:workspaceId", taskRoutes);

  // Initiative assignees routes
  app.use("/api/workspaces/:workspaceId/initiatives", initiativeAssigneesRoutes);

  // Initiative dependency routes (GET workspace-level + POST/DELETE initiative-scoped)
  app.use("/api/workspaces/:workspaceId", initiativeDependenciesRoutes);

  // Pulse AI routes
  app.use("/api/pulse", pulseRoutes);

  // Pace Bucket 2 v1 — live workflow execution SSE endpoint
  // (GET /api/pulse/chat/stream). Mounted alongside pulseRoutes so the
  // POST /chat/stream/token endpoint (in pulse.ts) and the GET /chat/stream
  // endpoint (here) share the /api/pulse path namespace.
  app.use("/api/pulse", paceChatStreamRoutes);

  // Onboarding draft/commit/discard routes (Phase 2)
  app.use("/api/onboarding", onboardingRoutes);

  // Notification routes
  app.use("/api/notifications", notificationRoutes);

  // Admin routes
  app.use("/api/admin", adminRoutes);

  // System admin routes
  app.use("/api/system-admin", systemAdminRoutes);

  // Strategy graph routes
  app.use("/api/workspaces/:workspaceId/strategy-graph", strategyGraphRoutes);

  // Integration routes
  app.use("/api/workspaces/:workspaceId/integrations", integrationRoutes);

  // Fixed-path OAuth callback (no auth required — OAuth redirect from provider)
  app.use("/api/integrations/callback", oauthCallbackRouter);

  // Privacy & Data routes — user-owned, no workspace param
  app.use("/api/privacy", privacyAuditRoutes);

  // GitHub App routes — workspace-scoped (install URL, repos, mappings)
  app.use("/api/workspaces/:workspaceId/github", githubAppRoutes);

  // GitHub App callback (fixed path, hit by GitHub redirect after install)
  app.use("/api/integrations/github", githubCallbackRouter);

  // GitHub webhook receiver — HMAC-verified, no JWT/session
  app.use("/api/integrations/github/webhook", githubWebhookRoutes);

  // Control Plane API (versioned, API key auth)
  app.use("/api/v1/control-plane", controlPlaneRoutes);

  // Remote MCP for agent members and workspace keys (API key auth)
  app.use("/mcp", mcpRoutes);

  // API key management (JWT/session auth, admin-only)
  app.use("/api/workspaces/:workspaceId/api-keys", apiKeyRoutes);

  // A shared report, read by its link with no sign in
  app.use("/api/shared-reports", sharedReportRoutes);

  // A shared roadmap, read by its link with no sign in
  app.use("/api/shared-roadmaps", sharedRoadmapRoutes);

  // Catalog app logos, read by an <img> with no sign in
  app.use("/api/integration-logos", integrationLogoRoutes);

  // Paid edition routes (empty in the public copy)
  registerEditionRoutes(app);

  // An API path no route answers is a 404 in JSON. Without this it falls
  // through to the page fallback, which answers 200 with the app's HTML.
  app.use("/api", (_req, res) => {
    res.status(404).json({ success: false, error: "Not found" });
  });

  return httpServer;
}
