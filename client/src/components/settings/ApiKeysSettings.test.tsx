import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen } from "@/test/test-utils";
import { ApiKeysSettings } from "./ApiKeysSettings";

const auth = vi.hoisted(() => ({ features: {} as Record<string, boolean> }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1", role: "owner", features: auth.features }, accessToken: "t" }),
}));

function renderWith(features: Record<string, boolean>) {
  auth.features = features;
  server.use(http.get("*/api/workspaces/ws-1/api-keys", () => HttpResponse.json({ success: true, data: [] })));
  renderWithProviders(<ApiKeysSettings workspaceId="ws-1" />);
}

// fails_when=a workspace with no forecasts is told /capacity is available: the
// route answers 403 on Cloud Free and 404 on a self-hosted server
describe("API keys settings, the endpoint list", () => {
  it("leaves /capacity out where forecasts are off", async () => {
    renderWith({ predictiveIntelligence: false });
    expect(await screen.findByText(/Available endpoints:/)).toHaveTextContent(
      "/priorities, /alignment-check, /report-progress, /context",
    );
  });

  it("lists /capacity where forecasts are on", async () => {
    renderWith({ predictiveIntelligence: true });
    expect(await screen.findByText(/Available endpoints:/)).toHaveTextContent(
      "/priorities, /alignment-check, /capacity, /report-progress, /context",
    );
  });
});
