import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import { InitiativeRailKr } from "./InitiativeRailKr";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        queryFn: getQueryFn({ on401: "returnNull" }),
      },
      mutations: { retry: false },
    },
  });
}

describe("InitiativeRailKr", () => {
  it("renders KR title + status pill + progress bar when KR is linked", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1" },
          kr: {
            id: "k1",
            title: "Trial→paid 8%",
            status: "on_track",
            progressPercent: 47,
            currentValue: "5",
            baseline: "0",
            target: "8",
            unit: "%",
          },
        } }),
      ),
    );
    renderWithProviders(<InitiativeRailKr workspaceId="ws1" initiativeId="i1" />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText("Trial→paid 8%")).toBeInTheDocument();
    expect(screen.getByText(/47%/)).toBeInTheDocument();
  });

  it("a linked Key Result nobody measured says no baseline yet, never 0%", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1" },
          // The server computes 0 from the nulls; the rail must not show it.
          kr: { id: "k1", title: "Triple weekly active users", status: "not_started", progressPercent: 0, currentValue: null, baseline: null, target: "900", unit: "users" },
        } }),
      ),
    );
    renderWithProviders(<InitiativeRailKr workspaceId="ws1" initiativeId="i1" />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText("No baseline yet")).toBeInTheDocument();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("renders empty-state copy when no KR linked (no disabled-button stub)", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: { initiative: { id: "i1" }, kr: null } }),
      ),
    );
    renderWithProviders(<InitiativeRailKr workspaceId="ws1" initiativeId="i1" />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText(/No KR linked yet/i)).toBeInTheDocument();
    // Regression: the "Change KR →" / "Link a Key Result" disabled buttons
    // were dropped because they had cursor:not-allowed and looked broken.
    expect(
      screen.queryByRole("button", { name: /change kr|link a key result/i }),
    ).not.toBeInTheDocument();
  });
});
