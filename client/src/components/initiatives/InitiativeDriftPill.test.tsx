import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { InitiativeDriftPill } from "./InitiativeDriftPill";

const auth = vi.hoisted(() => ({ features: undefined as Record<string, boolean> | undefined }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws1", features: auth.features } }),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

beforeEach(() => {
  auth.features = undefined;
  // useInitiativeDriftFinding pulls accessToken from localStorage for headers.
  localStorage.setItem("accessToken", "test-access-token");
});

describe("InitiativeDriftPill", () => {
  it("never asks for a finding when Drift Radar is off (Cloud Free, self-host)", async () => {
    auth.features = { driftRadarBasic: false };
    const hit = vi.fn();
    server.use(
      http.get("/api/workspaces/:wsId/drift-radar/findings/by-initiative/:id", () => {
        hit();
        return HttpResponse.json({ success: true, data: null });
      }),
    );
    renderWithProviders(<InitiativeDriftPill workspaceId="ws1" initiativeId="i1" />, { queryClient: makeQueryClient() });
    await new Promise((r) => setTimeout(r, 30));
    expect(hit).not.toHaveBeenCalled();
  });

  it("renders nothing when there is no active finding", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/drift-radar/findings/by-initiative/:id",
        () => HttpResponse.json({ success: true, data: null }),
      ),
    );
    const { container } = renderWithProviders(
      <InitiativeDriftPill workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    // Wait for the query to resolve to null.
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('[data-testid="initiative-drift-pill"]')).toBeNull();
  });

  it("renders a pill with rounded score when a finding exists", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/drift-radar/findings/by-initiative/:id",
        () =>
          HttpResponse.json({
            success: true,
            data: {
              id: "f1",
              initiativeId: "i1",
              workspaceId: "ws1",
              driftScore: "67.30",
              severity: "medium",
              signalBreakdown: {
                execution: 80,
                momentum: 30,
                goal: 0,
                ownerEngagement: 40,
                focus: null,
              },
              signalAgreementCount: 1,
              claim: "Stale check-ins on linked KR.",
              suggestedAction: "Trigger a check-in.",
              status: "new",
              computedAt: "2026-05-05T18:00:00Z",
              evidence: [],
            },
          }),
      ),
    );
    renderWithProviders(
      <InitiativeDriftPill workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    const pill = await screen.findByTestId("initiative-drift-pill");
    expect(pill).toHaveTextContent(/Drifting · 67\/100/);
  });

  it("opens a popover with per-signal breakdown + suggested action when clicked", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/drift-radar/findings/by-initiative/:id",
        () =>
          HttpResponse.json({
            success: true,
            data: {
              id: "f1",
              initiativeId: "i1",
              workspaceId: "ws1",
              driftScore: "75.00",
              severity: "high",
              signalBreakdown: {
                execution: 90,
                momentum: 50,
                goal: 70,
                ownerEngagement: 20,
                focus: null,
              },
              signalAgreementCount: 2,
              claim: "Two signals agree this is drifting.",
              suggestedAction: "Open with the owner today.",
              status: "new",
              computedAt: "2026-05-05T18:00:00Z",
              evidence: [],
            },
          }),
      ),
    );
    renderWithProviders(
      <InitiativeDriftPill workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    fireEvent.click(await screen.findByTestId("initiative-drift-pill"));
    expect(await screen.findByText(/Two signals agree/i)).toBeInTheDocument();
    expect(screen.getByText("Execution")).toBeInTheDocument();
    expect(screen.getByText("Momentum")).toBeInTheDocument();
    expect(screen.getByText(/Open with the owner today/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view all/i })).toHaveAttribute(
      "href",
      "/drift-radar",
    );
  });

  it("hides Focus row when focus is null (cold-start workspace)", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/drift-radar/findings/by-initiative/:id",
        () =>
          HttpResponse.json({
            success: true,
            data: {
              id: "f1",
              initiativeId: "i1",
              workspaceId: "ws1",
              driftScore: "55.00",
              severity: "medium",
              signalBreakdown: {
                execution: 80,
                momentum: 30,
                goal: 0,
                ownerEngagement: 40,
                focus: null,
              },
              signalAgreementCount: 1,
              claim: "Stale check-ins.",
              suggestedAction: null,
              status: "new",
              computedAt: "2026-05-05T18:00:00Z",
              evidence: [],
            },
          }),
      ),
    );
    renderWithProviders(
      <InitiativeDriftPill workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    fireEvent.click(await screen.findByTestId("initiative-drift-pill"));
    await screen.findByText("Execution");
    expect(screen.getByText("Focus")).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
  });

  it("indicates snoozed state in pill label", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/drift-radar/findings/by-initiative/:id",
        () =>
          HttpResponse.json({
            success: true,
            data: {
              id: "f1",
              initiativeId: "i1",
              workspaceId: "ws1",
              driftScore: "55.00",
              severity: "medium",
              signalBreakdown: {
                execution: 80,
                momentum: 30,
                goal: 0,
                ownerEngagement: 40,
                focus: null,
              },
              signalAgreementCount: 1,
              claim: "x",
              suggestedAction: null,
              status: "snoozed",
              computedAt: "2026-05-05T18:00:00Z",
              evidence: [],
            },
          }),
      ),
    );
    renderWithProviders(
      <InitiativeDriftPill workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    const pill = await screen.findByTestId("initiative-drift-pill");
    expect(pill).toHaveTextContent(/snoozed/i);
  });
});
