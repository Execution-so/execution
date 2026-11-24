import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { SurfaceCoachmarks } from "./SurfaceCoachmarks";

const mockSetPref = vi.fn().mockResolvedValue(undefined);
const useAuthMock = vi.fn();

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => useAuthMock(),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/hooks/use-user-prefs", () => ({
  useUserPrefs: () => ({ prefs: {}, setPref: mockSetPref, isPending: false }),
}));

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

// Controllable useLocation for the auto-dismiss-on-navigate test.
// useLocationOverride = null means the real memory-location (from renderWithProviders) is used.
let useLocationOverride: (() => [string, (to: string) => void]) | null = null;

vi.mock("wouter", async () => {
  const actual = await vi.importActual<typeof import("wouter")>("wouter");
  return {
    ...actual,
    useLocation: (...args: Parameters<(typeof actual)["useLocation"]>) => {
      if (useLocationOverride) return useLocationOverride();
      return actual.useLocation(...args);
    },
  };
});

const baseAuth = {
  user: {
    id: "u1",
    email: "u@example.com",
    fullName: "Test User",
    tourCompletedAt: "2026-05-09T00:00:00Z",
    coachmarksSeen: {},
  },
  currentWorkspace: { id: "w1", onboardingCompleted: true },
};

beforeEach(async () => {
  vi.clearAllMocks();
  mockSetPref.mockResolvedValue(undefined);
  useAuthMock.mockReturnValue(baseAuth);
  useLocationOverride = null;
  document.body.replaceChildren();
});

function setAnchor(slug: string) {
  const a = document.createElement("div");
  a.setAttribute("data-coachmark-anchor", slug);
  document.body.appendChild(a);
}

describe("SurfaceCoachmarks", () => {
  it("does NOT render when not on a configured surface", () => {
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/dashboard" });
    expect(screen.queryByTestId(/^surface-coachmark-/)).not.toBeInTheDocument();
  });

  it("renders the plans coachmark on /plans when unseen", () => {
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    expect(screen.getByTestId("surface-coachmark-plans-card")).toBeInTheDocument();
    expect(screen.getByText(/Your strategy lives here/)).toBeInTheDocument();
  });

  it("renders the plans coachmark on /plans/:id (detail page)", () => {
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans/abc123" });
    expect(screen.getByTestId("surface-coachmark-plans-card")).toBeInTheDocument();
  });

  it("renders the drift coachmark with Learn more link", () => {
    setAnchor("drift-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/drift-radar" });
    const link = screen.getByTestId("surface-coachmark-drift-learn-more") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/drift-radar/guide");
  });

  it("hides when surface already seen", () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      user: { ...baseAuth.user, coachmarksSeen: { plans: "2026-05-09T00:00:00Z" } },
    });
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    expect(screen.queryByTestId("surface-coachmark-plans-card")).not.toBeInTheDocument();
  });

  it("hides when global tour has not been completed", () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      user: { ...baseAuth.user, tourCompletedAt: null },
    });
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    expect(screen.queryByTestId("surface-coachmark-plans-card")).not.toBeInTheDocument();
  });

  it("Got it click persists coachmarksSeen[surface] with ISO timestamp", () => {
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    fireEvent.click(screen.getByTestId("surface-coachmark-plans-primary"));
    expect(mockSetPref).toHaveBeenCalledWith(
      "coachmarksSeen",
      expect.objectContaining({ plans: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) }),
    );
  });

  it("merges into existing coachmarksSeen on dismiss", () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      user: {
        ...baseAuth.user,
        coachmarksSeen: { initiatives: "2026-05-09T00:00:00Z" },
      },
    });
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    fireEvent.click(screen.getByTestId("surface-coachmark-plans-primary"));
    expect(mockSetPref).toHaveBeenCalledWith(
      "coachmarksSeen",
      expect.objectContaining({
        initiatives: "2026-05-09T00:00:00Z",
        plans: expect.any(String),
      }),
    );
  });

  it("Skip click also dismisses + persists", () => {
    setAnchor("plans-header");
    renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    fireEvent.click(screen.getByTestId("surface-coachmark-plans-secondary"));
    expect(mockSetPref).toHaveBeenCalled();
  });

  it("fires coachmark_shown exactly once per surface mount (StrictMode safe)", async () => {
    const posthog = (await import("posthog-js")).default as unknown as { capture: ReturnType<typeof vi.fn> };
    setAnchor("plans-header");
    const { rerender } = renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });
    // Initial render fires once.
    expect(posthog.capture).toHaveBeenCalledWith("coachmark_shown", { surface: "plans" });
    const initialCount = (posthog.capture as ReturnType<typeof vi.fn>).mock.calls.filter(
      ([evt]) => evt === "coachmark_shown",
    ).length;
    expect(initialCount).toBe(1);
    rerender(<SurfaceCoachmarks />);
    const afterRerenderCount = (posthog.capture as ReturnType<typeof vi.fn>).mock.calls.filter(
      ([evt]) => evt === "coachmark_shown",
    ).length;
    expect(afterRerenderCount).toBe(1);
  });

  it("auto-dismisses-on-navigate when user moves to a different surface", async () => {
    // Use the module-level useLocationOverride to control what useLocation returns.
    // This avoids vi.doMock's module-cache problems with statically-imported modules.
    useLocationOverride = () => ["/plans", () => {}];

    setAnchor("plans-header");
    setAnchor("initiatives-header");
    const { rerender } = renderWithProviders(<SurfaceCoachmarks />, { initialPath: "/plans" });

    expect(screen.getByTestId("surface-coachmark-plans-card")).toBeInTheDocument();

    useLocationOverride = () => ["/initiatives", () => {}];
    rerender(<SurfaceCoachmarks />);

    await vi.waitFor(() => {
      expect(mockSetPref).toHaveBeenCalledWith(
        "coachmarksSeen",
        expect.objectContaining({ plans: expect.any(String) }),
      );
    });
    expect(screen.getByTestId("surface-coachmark-initiatives-card")).toBeInTheDocument();
  });
});
