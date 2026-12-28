import { ReactNode } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import Settings from "./Settings";

// ---------------------------------------------------------------------------
// Mocks: match pattern from Settings.defaultView.test.tsx
// ---------------------------------------------------------------------------

// AppLayout passes children straight through.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// Heavy settings sub-pages.
vi.mock("@/components/settings/BillingSettings", () => ({
  BillingSettings: () => null,
}));
vi.mock("@/components/settings/AuditLogSettings", () => ({
  AuditLogSettings: () => null,
}));
vi.mock("@/components/settings/AIUsageSettings", () => ({
  AIUsageSettings: () => null,
}));
vi.mock("@/components/settings/ApiKeysSettings", () => ({
  ApiKeysSettings: () => null,
}));
vi.mock("@/components/settings/SlackBotSettings", () => ({
  SlackBotSettings: () => null,
}));

// Workspace/team API hooks.
vi.mock("@/hooks/use-api", () => ({
  useWorkspaceMembers: () => ({ data: { members: [] }, isLoading: false, isError: false }),
  useWorkspaceInvitations: () => ({ data: { invitations: [] } }),
  useInviteMember: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
  useTeams: () => ({ data: { teams: [] }, isLoading: false }),
  useCreateTeam: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTeam: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTeamMembers: () => ({ data: { members: [] }, isLoading: false }),
  useAddTeamMember: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTeamMemberRole: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveTeamMember: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

// Sonner toast.
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const { mockSetUserPref, useAuthMock, posthogCapture } = vi.hoisted(() => ({
  mockSetUserPref: vi.fn().mockResolvedValue(undefined),
  useAuthMock: vi.fn(),
  posthogCapture: vi.fn(),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => useAuthMock(),
  AuthProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/hooks/use-user-prefs", () => ({
  useUserPrefs: () => ({
    prefs: {},
    setPref: mockSetUserPref,
    isPending: false,
  }),
}));

vi.mock("posthog-js", () => ({
  default: { capture: posthogCapture },
}));

const baseAuth = {
  user: {
    id: "u1",
    email: "u@example.com",
    fullName: "Test User",
    tourCompletedAt: "2026-05-09T00:00:00Z",
    coachmarksSeen: { plans: "2026-05-09T00:00:00Z" },
  },
  currentWorkspace: { id: "w1", onboardingCompleted: true },
  accessToken: "test-token",
};

beforeEach(() => {
  mockSetUserPref.mockClear();
  posthogCapture.mockClear();
  useAuthMock.mockReset();
  useAuthMock.mockReturnValue(baseAuth);
});

describe("Settings — Replay surface coachmarks button", () => {
  it("writes empty object to coachmarksSeen and fires PostHog event", async () => {
    renderWithProviders(<Settings />, { initialPath: "/dashboard/settings", withAuth: true });
    const button = await screen.findByTestId("replay-coachmarks-button");
    fireEvent.click(button);
    await vi.waitFor(() => {
      expect(mockSetUserPref).toHaveBeenCalledWith("coachmarksSeen", {});
    });
    expect(posthogCapture).toHaveBeenCalledWith("coachmark_replayed");
  });
});

// protects=in-app Stripe D18: Stripe's return link names its workspace, so a switch made in another tab during checkout cannot send it to the wrong one;
// fails_when=the link is ignored, or it switches to a workspace the user is not a member of.
describe("Settings — a link that names its workspace", () => {
  const w1 = { id: "w1", onboardingCompleted: true };
  const w2 = { id: "w2", onboardingCompleted: true };

  it("switches to the named workspace when the user is a member", async () => {
    const setCurrentWorkspace = vi.fn();
    useAuthMock.mockReturnValue({ ...baseAuth, workspaces: [w1, w2], setCurrentWorkspace });
    renderWithProviders(<Settings />, { initialPath: "/settings?section=billing&workspace=w2", withAuth: true });
    await vi.waitFor(() => expect(setCurrentWorkspace).toHaveBeenCalledWith(w2));
  });

  // fails_when=the link keeps forcing its workspace, so the switcher seems to do nothing on the return page.
  it("switches once; a switch the user makes afterwards is not undone", async () => {
    const setCurrentWorkspace = vi.fn();
    useAuthMock.mockReturnValue({ ...baseAuth, workspaces: [w1, w2], setCurrentWorkspace });
    const { rerender } = renderWithProviders(<Settings />, { initialPath: "/settings?section=billing&workspace=w2", withAuth: true });
    await vi.waitFor(() => expect(setCurrentWorkspace).toHaveBeenCalledTimes(1));
    // The app is on w2 now, then the user picks w1 in the switcher.
    useAuthMock.mockReturnValue({ ...baseAuth, currentWorkspace: w2, workspaces: [w1, w2], setCurrentWorkspace });
    rerender(<Settings />);
    useAuthMock.mockReturnValue({ ...baseAuth, currentWorkspace: w1, workspaces: [w1, w2], setCurrentWorkspace });
    rerender(<Settings />);
    await new Promise((r) => setTimeout(r, 20));
    expect(setCurrentWorkspace).toHaveBeenCalledTimes(1);
  });

  it("stays put for a workspace the user is not in, or the one already open", async () => {
    const setCurrentWorkspace = vi.fn();
    useAuthMock.mockReturnValue({ ...baseAuth, workspaces: [w1, w2], setCurrentWorkspace });
    renderWithProviders(<Settings />, { initialPath: "/settings?section=billing&workspace=w9", withAuth: true });
    renderWithProviders(<Settings />, { initialPath: "/settings?section=billing&workspace=w1", withAuth: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(setCurrentWorkspace).not.toHaveBeenCalled();
  });
});
