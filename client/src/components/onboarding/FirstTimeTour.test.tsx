import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { FirstTimeTour, computeCardPosition } from "./FirstTimeTour";

const mockSetPref = vi.fn().mockResolvedValue(undefined);
const useAuthMock = vi.fn();

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => useAuthMock(),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/hooks/use-user-prefs", () => ({
  useUserPrefs: () => ({ prefs: {}, setPref: mockSetPref, isPending: false }),
}));

// The sidebar's paid items, which differ by edition. A Drift Radar item by
// default, so the four-step tour is the same test in both.
const edition = vi.hoisted(() => ({ nav: [{ href: "/drift-radar" }] as { href: string }[] }));
vi.mock("@/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/edition")>()),
  get editionNav() {
    return edition.nav;
  },
}));

const baseAuth = {
  user: {
    id: "u1",
    email: "u@example.com",
    fullName: "Test User",
    tourCompletedAt: null,
  },
  currentWorkspace: { id: "w1", onboardingCompleted: true },
};

beforeEach(() => {
  mockSetPref.mockClear();
  useAuthMock.mockReset();
  useAuthMock.mockReturnValue(baseAuth);
  edition.nav = [{ href: "/drift-radar" }];
  document.body.replaceChildren();
  // Provide a fake anchor for step 1 so the layout effect resolves a rect.
  const anchor = document.createElement("div");
  anchor.setAttribute("data-tour-anchor", "momentum-header");
  document.body.appendChild(anchor);
});

describe("FirstTimeTour", () => {
  it("renders step 1 of 4 when gating allows", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    expect(screen.queryByTestId("first-time-tour")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    expect(screen.getByTestId("first-time-tour")).toBeInTheDocument();
    expect(screen.getByTestId("first-time-tour-step-counter").textContent).toMatch(/1\/4/);
    expect(screen.getByText(/Welcome to Momentum/)).toBeInTheDocument();
  });

  it("does NOT render when workspace onboarding is incomplete", () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      currentWorkspace: { id: "w1", onboardingCompleted: false },
    });
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    expect(screen.queryByTestId("first-time-tour")).not.toBeInTheDocument();
  });

  it("does NOT render when tourCompletedAt is set", () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      user: { ...baseAuth.user, tourCompletedAt: "2026-04-01T00:00:00Z" },
    });
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    expect(screen.queryByTestId("first-time-tour")).not.toBeInTheDocument();
  });

  it("does NOT render off /dashboard", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/drift-radar" });
    expect(screen.queryByTestId("first-time-tour")).not.toBeInTheDocument();
  });

  it("Next advances to step 2", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    fireEvent.click(screen.getByTestId("first-time-tour-primary"));
    expect(screen.getByTestId("first-time-tour-step-counter").textContent).toMatch(/2\/4/);
    expect(screen.getByText(/Drift Radar/)).toBeInTheDocument();
  });

  // The copy audit (T13) took the time claim out everywhere: a new initiative
  // waits 7 days before any drift finding is built.
  it("makes no week one promise at the Drift Radar stop", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    fireEvent.click(screen.getByTestId("first-time-tour-primary"));
    const card = screen.getByTestId("first-time-tour");
    expect(card).toHaveTextContent(/drifting from their Key Results/);
    expect(card.textContent).not.toMatch(/week one|QBR/i);
  });

  // protects=the tour never points at a sidebar item that is not there;
  // fails_when=a workspace whose plan or edition has no Drift Radar is walked to a missing anchor, or the counter still says 4.
  it.each([
    ["the plan has no Drift Radar", () => useAuthMock.mockReturnValue({ ...baseAuth, currentWorkspace: { ...baseAuth.currentWorkspace, features: { driftRadarBasic: false } } })],
    ["the edition has no Drift Radar", () => { edition.nav = []; }],
  ])("skips the Drift Radar stop when %s", (_name, arrange) => {
    arrange();
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    expect(screen.getByTestId("first-time-tour-step-counter").textContent).toMatch(/1\/3/);
    fireEvent.click(screen.getByTestId("first-time-tour-primary"));
    expect(screen.getByTestId("first-time-tour-step-counter").textContent).toMatch(/2\/3/);
    expect(screen.getByText(/Talk to Pace/)).toBeInTheDocument();
    expect(screen.queryByText(/Drift Radar/)).toBeNull();
  });

  it("on the last step the Next label is 'Got it' and clicking persists", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    fireEvent.click(screen.getByTestId("first-time-tour-primary"));
    fireEvent.click(screen.getByTestId("first-time-tour-primary"));
    fireEvent.click(screen.getByTestId("first-time-tour-primary"));
    expect(screen.getByTestId("first-time-tour-step-counter").textContent).toMatch(/4\/4/);
    expect(screen.getByText(/jump anywhere/i)).toBeInTheDocument();
    const finalBtn = screen.getByTestId("first-time-tour-primary");
    expect(finalBtn.textContent).toBe("Got it");
    fireEvent.click(finalBtn);
    expect(mockSetPref).toHaveBeenCalledWith(
      "tourCompletedAt",
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );
  });

  it("Skip persists tourCompletedAt and dismisses", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    fireEvent.click(screen.getByTestId("first-time-tour-secondary"));
    expect(mockSetPref).toHaveBeenCalledWith(
      "tourCompletedAt",
      expect.any(String),
    );
  });

  it("ESC dismisses and persists", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(mockSetPref).toHaveBeenCalledWith("tourCompletedAt", expect.any(String));
  });

  it("clicking the backdrop dismisses", () => {
    renderWithProviders(<FirstTimeTour />, { initialPath: "/dashboard" });
    fireEvent.click(screen.getByRole("button", { name: "Take a quick tour" }));
    fireEvent.click(screen.getByTestId("first-time-tour-backdrop"));
    expect(mockSetPref).toHaveBeenCalledWith("tourCompletedAt", expect.any(String));
  });
});

describe("computeCardPosition", () => {
  const viewport = { width: 1280, height: 800 };
  const card = { width: 320, height: 180 };
  const anchor = (overrides: Partial<DOMRect> = {}): DOMRect =>
    ({
      top: 100,
      left: 200,
      right: 280,
      bottom: 140,
      width: 80,
      height: 40,
      x: 200,
      y: 100,
      toJSON: () => ({}),
      ...overrides,
    } as DOMRect);

  it("places the card below the anchor for 'below'", () => {
    const pos = computeCardPosition(anchor(), "below", viewport, card);
    expect(pos.top).toBe(140 + 12);
    expect(pos.left).toBe(200);
  });

  it("places the card to the right for 'right'", () => {
    const pos = computeCardPosition(anchor(), "right", viewport, card);
    expect(pos.top).toBe(100);
    expect(pos.left).toBe(280 + 12);
  });

  it("clamps the card inside the viewport when anchor is in the bottom-right", () => {
    const fab = anchor({ top: 720, left: 1200, right: 1256, bottom: 776, width: 56, height: 56, x: 1200, y: 720 });
    const pos = computeCardPosition(fab, "above-left", viewport, card);
    expect(pos.top).toBe(528);
    expect(pos.left).toBe(936);
  });

  it("never places the card off-screen when the anchor is at the right edge", () => {
    const right = anchor({ left: 1270, right: 1278, top: 100, bottom: 140, x: 1270, y: 100, width: 8, height: 40 });
    const pos = computeCardPosition(right, "right", viewport, card);
    expect(pos.left).toBeLessThanOrEqual(viewport.width - card.width - 16);
  });
});
