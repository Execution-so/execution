import { describe, it, expect, vi, beforeEach } from "vitest";

// The public copy ships edition-apps.public.ts as edition-apps.ts.
vi.mock("../edition-apps", () => import("../edition-apps.public"));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));
// Stub db, storage and the catalog so importing the router opens no connection.
vi.mock("../db", () => ({ db: {} as any, pool: {} as any }));
vi.mock("../storage", () => ({ getIntegrationByType: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../lib/integrations/catalog/catalog-store", () => ({
  getIntegrationCatalogForWorkspace: vi.fn(),
  getIntegrationCatalogCount: vi.fn(),
}));
vi.mock("../lib/billing/tier-guard", () => ({
  requireConnector: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../lib/oauth-state", () => ({
  createSignedState: vi.fn().mockReturnValue("signed-state"),
  verifySignedState: vi.fn(),
}));
vi.mock("../lib/pace/knowledge/scope-filter", () => ({
  paceKnowledgeScopeFilter: vi.fn().mockReturnValue(undefined),
}));

import integrationRoutes from "./integrations";
import { getOAuthUrl } from "../lib/integrations/oauth-helpers";

/** Runs POST /:type/connect past its (mocked) guards and returns the response spies. */
async function connect(type: string) {
  const layer = (integrationRoutes as any).stack.find(
    (l: any) => l.route?.path === "/:type/connect" && l.route.methods?.post,
  );
  const handlers = layer.route.stack.map((s: any) => s.handle);
  const res: any = { json: vi.fn(), status: vi.fn().mockReturnThis() };
  await handlers[handlers.length - 1]({ workspaceId: "ws-1", params: { type }, user: { id: "user-1" } }, res, () => {});
  return res;
}

const scopesAsked = (res: any) =>
  new URL(res.json.mock.calls[0][0].data.authUrl).searchParams.get("scope")!.split(" ");

beforeEach(() => {
  for (const tool of ["LINEAR", "JIRA", "SLACK", "CLICKUP"]) {
    process.env[`${tool}_CLIENT_ID`] = "test-client-id";
    process.env[`${tool}_CLIENT_SECRET`] = "test-client-secret";
  }
});

// fails_when=the free edition connects a paid tool, or asks a tool for write access it never uses
describe("POST /:type/connect, free edition", () => {
  it.each(["slack", "clickup"])("refuses %s even when its client id is set", async (type) => {
    const res = await connect(type);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "Invalid integration type" });
  });

  it("names the two settings a tool needs when its client id is missing", async () => {
    delete process.env.JIRA_CLIENT_ID;
    const res = await connect("jira");
    expect(res.status).toHaveBeenCalledWith(501);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: "Jira is not set up on this server. Set JIRA_CLIENT_ID and JIRA_CLIENT_SECRET.",
    });
  });

  it("asks Linear for read access only", async () => {
    expect(scopesAsked(await connect("linear"))).toEqual(["read"]);
  });

  it("asks Jira for read access and a refresh token, and no write access", async () => {
    expect(scopesAsked(await connect("jira"))).toEqual(["read:jira-work", "read:jira-user", "offline_access"]);
  });
});

// fails_when=a Jira connection gets no refresh token, so it stops working an hour after connecting
describe("Jira OAuth scopes, every edition", () => {
  it("asks for offline_access, the only way Atlassian issues a refresh token", () => {
    const scope = new URL(getOAuthUrl("jira", "state", "https://example.com/cb")!).searchParams.get("scope")!;
    expect(scope.split(" ")).toEqual(expect.arrayContaining(["write:jira-work", "offline_access"]));
  });
});
