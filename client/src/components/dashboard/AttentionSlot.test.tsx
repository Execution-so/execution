import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server as mswServer } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { AttentionSlot } from "./AttentionSlot";

// AttentionSlot reads `currentWorkspace?.id` from useAuth — its slot fetch +
// sparkline fetch are both `enabled` on that. AuthProvider hydrates from
// localStorage `accessToken` then GETs /api/auth/me, so we seed both.

const wsId = "ws-test-spark";

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  localStorage.setItem("currentWorkspaceId", wsId);
  mswServer.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: {
          id: "u1",
          email: "u@x.com",
          fullName: "U",
          isSystemAdmin: false,
        },
        workspaces: [
          {
            id: wsId,
            name: "Test WS",
            slug: "test-ws",
            avatarUrl: null,
            plan: "pro_plus",
            role: "owner",
          },
        ],
      } }),
    ),
    // refreshTeams fans out two requests when the workspace mounts; stub both
    // so jsdom doesn't surface unhandled-fetch noise.
    http.get(`/api/workspaces/${wsId}/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: [] } }),
    ),
    http.get(`/api/workspaces/${wsId}/me/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: [] } }),
    ),
  );
});

afterEach(() => {
  localStorage.clear();
});

describe("AttentionSlot sparkline (v3 slots)", () => {
  it("renders an inline sparkline for slots with sparkPath when series >= 2", async () => {
    mswServer.use(
      http.get(`/api/workspaces/${wsId}/dashboard/drift-score`, () =>
        HttpResponse.json({
          success: true,
          data: { items: [{ claim: "x" }], count: 50 },
        }),
      ),
      http.get(`/api/workspaces/${wsId}/dashboard/metric-sparkline`, () =>
        HttpResponse.json({ success: true, data: { series: [10, 20, 30, 40] } }),
      ),
    );
    renderWithProviders(<AttentionSlot slotKey="drift_score" />, {
      withAuth: true,
      queryClient: makeTestClient(),
    });
    expect(
      await screen.findByTestId("attention-slot-sparkline-drift_score"),
    ).toBeInTheDocument();
  });

  it("D3: does NOT add the flex-row layout for slots WITHOUT sparkPath", async () => {
    mswServer.use(
      http.get(`/api/workspaces/${wsId}/drift-radar/findings`, () =>
        HttpResponse.json({ success: true, data: { items: [], count: 0 } }),
      ),
    );
    renderWithProviders(<AttentionSlot slotKey="drift" />, {
      withAuth: true,
      queryClient: makeTestClient(),
    });
    const slot = await screen.findByTestId("attention-slot-drift");
    expect(
      screen.queryByTestId("attention-slot-sparkline-drift"),
    ).not.toBeInTheDocument();
    // The count must NOT be wrapped in the sparkline flex row for original slots.
    expect(
      slot.querySelector('[data-testid="attention-slot-count-row"]'),
    ).toBeNull();
  });

  it("hides the sparkline when series has fewer than 2 points", async () => {
    mswServer.use(
      http.get(`/api/workspaces/${wsId}/dashboard/drift-score`, () =>
        HttpResponse.json({ success: true, data: { items: [], count: 0 } }),
      ),
      http.get(`/api/workspaces/${wsId}/dashboard/metric-sparkline`, () =>
        HttpResponse.json({ success: true, data: { series: [10] } }),
      ),
    );
    renderWithProviders(<AttentionSlot slotKey="drift_score" />, {
      withAuth: true,
      queryClient: makeTestClient(),
    });
    // Wait until the slot itself has rendered so we know the auth + data
    // round-trip is complete before asserting the sparkline absence.
    await screen.findByTestId("attention-slot-drift_score");
    await waitFor(() =>
      expect(
        screen.queryByTestId("attention-slot-sparkline-drift_score"),
      ).not.toBeInTheDocument(),
    );
  });
});
