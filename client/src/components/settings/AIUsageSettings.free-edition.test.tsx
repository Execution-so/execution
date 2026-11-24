import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { AIUsageSettings } from "./AIUsageSettings";
import { ModelKeySettings } from "./ModelKeySettings";

// The public copy ships edition.public.tsx as edition.tsx; this swaps it in.
vi.mock("@/edition", () => import("@/edition.public"));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1", role: "owner" }, user: { id: "u-1" } }),
}));
// jsdom gives the chart no size; it is not what this file checks.
vi.mock("recharts", () => {
  const Nothing = () => null;
  return { BarChart: Nothing, Bar: Nothing, XAxis: Nothing, YAxis: Nothing, Tooltip: Nothing, CartesianGrid: Nothing, ResponsiveContainer: Nothing };
});

// fails_when=a self-hosted admin on their own key is shown a quota that nothing enforces, or a plan they do not have
describe("Settings, AI usage, free edition", () => {
  it("shows this month's tokens with no limit, no meter and no quota to edit", async () => {
    server.use(
      http.get("/api/admin/workspace/ws-1/stats", () =>
        HttpResponse.json({
          success: true,
          data: {
            stats: { members: 1, plans: 0, objectives: 0, keyResults: 0, initiatives: 0 },
            aiUsage: { haikuTokensUsed: 1000, sonnetTokensUsed: 500, totalWeightedTokens: 3500, quotaLimit: 100000 },
          },
        })),
      http.get("/api/admin/workspace/ws-1/ai-request-logs", () => HttpResponse.json({ success: true, data: { logs: [] } })),
    );
    renderWithProviders(<AIUsageSettings workspaceId="ws-1" />, { queryClient: makeTestClient() });

    expect(await screen.findByText("3,500")).toBeInTheDocument();
    expect(screen.getByText(/No limit applies: the AI key is your own/)).toBeInTheDocument();
    expect(screen.queryByText(/quota/i)).toBeNull();
    expect(screen.queryByText(/10,000,000/)).toBeNull();
    expect(screen.queryByRole("button", { name: /edit quota/i })).toBeNull();
    expect(screen.getByRole("button", { name: /reset usage/i })).toBeInTheDocument();
  });

  it("offers a workspace key against the server's own, not against a plan", async () => {
    server.use(
      http.get("*/api/workspaces/:id/model-policy", () =>
        HttpResponse.json({ success: true, data: { policy: null, hasByokKey: false, keyLast4: null } })),
    );
    renderWithProviders(<ModelKeySettings workspaceId="ws-1" />);
    expect(await screen.findByText(/its own Anthropic API key/)).toBeInTheDocument();
    expect(screen.queryByText(/plan/i)).toBeNull();
  });
});
