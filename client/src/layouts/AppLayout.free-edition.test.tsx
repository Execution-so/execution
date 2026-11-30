import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen, within } from "@/test/test-utils";
import { AppLayout } from "./AppLayout";

// The public copy ships edition.public.tsx as edition.tsx; this swaps it in.
vi.mock("@/edition", () => import("@/edition.public"));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn(), identify: vi.fn() } }));
vi.mock("@/components/PaceChatWidget", () => ({ PaceChatWidget: () => null }));
vi.mock("@/components/onboarding/FirstTimeTour", () => ({ FirstTimeTour: () => null }));
vi.mock("@/components/coachmarks/SurfaceCoachmarks", () => ({ SurfaceCoachmarks: () => null }));

const user = { id: "u1", email: "dana@example.com", fullName: "Dana Rivera", isSystemAdmin: false, avatarUrl: null };
const workspace = { id: "w1", name: "Scenario", subscriptionTier: "free", plan: "free", trialEndsAt: null, onboardingCompleted: true };

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  localStorage.setItem("currentWorkspaceId", "w1");
  localStorage.setItem("activeTeamId", "__all__");
  server.use(
    http.get("/api/auth/me", () => HttpResponse.json({ success: true, data: { user, workspaces: [workspace] } })),
    http.get("/api/workspaces", () => HttpResponse.json({ success: true, data: { workspaces: [workspace] } })),
    http.get("/api/workspaces/w1/teams", () => HttpResponse.json({ success: true, data: { teams: [] } })),
    http.get("/api/workspaces/w1/me/teams", () => HttpResponse.json({ success: true, data: { teams: [] } })),
    http.get("/api/workspaces/w1/pace-memory/pending-count", () => HttpResponse.json({ success: true, data: { confirmed: 0, pending: 0 } })),
    http.get("/api/workspaces/w1/dashboard/pace-nudges", () => HttpResponse.json({ success: true, data: { nudges: [] } })),
    http.get("/api/notifications", () => HttpResponse.json({ success: true, data: { notifications: [], unreadCount: 0 } })),
  );
});
afterEach(() => {
  localStorage.clear();
  server.resetHandlers();
});

// fails_when=the free edition shows a paid nav item or a billing entry
describe("AppLayout, free edition", () => {
  it("lists only the free pages and no billing entries", async () => {
    const ue = userEvent.setup();
    renderWithProviders(<AppLayout><p>body</p></AppLayout>, { withAuth: true, initialPath: "/dashboard/momentum" });
    await screen.findByText("body");

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual([
      "/dashboard/momentum", "/pace",
      "/plans", "/roadmap", "/initiatives", "/tasks", "/commit-mappings",
      "/dashboard/team", "/integrations", "/settings",
    ]);

    await ue.click(within(screen.getByRole("banner")).getByRole("button", { name: /Dana R/ }));
    expect(await screen.findByRole("menuitem", { name: "Sign Out" })).toBeInTheDocument();
    expect(screen.queryByText("Subscription")).toBeNull();
    expect(screen.queryByText("Upgrade Plan")).toBeNull();
  });
});
