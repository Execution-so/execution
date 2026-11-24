import { isCloud } from "@/test/test-utils";
import { ReactNode } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";

// ---------------------------------------------------------------------------
// Mocks: copied from Settings.test.tsx's beforeEach fixture, adapted for the
// profile section + sub-nav (6.10, E12, G15.4). Two adaptations from the
// source fixture, both required for the new assertions below:
//   1. currentWorkspace gains role: "owner". The copied fixture's
//      currentWorkspace had no role and useWorkspaceMembers below returns an
//      empty members list, so isAdmin fell back to "viewer". The nav test
//      expects "settings-nav-integrations" (adminOnly) to be present, and
//      the "Manage sources" test needs the integrations section (also
//      adminOnly) to actually render instead of falling back to general.
//   2. refreshUser: vi.fn() added. Settings.tsx calls it after a successful
//      profile save (replacing the old window.location.reload(), which would
//      have wiped out the "Saved." indicator this suite tests for).
// ---------------------------------------------------------------------------

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// Radix Avatar.Image only renders its <img> once a real image load event
// fires, which jsdom never does, so swap in a synchronous passthrough so the
// alt-text a11y fix (2026-09-08) is actually observable in this suite.
vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ children, ...rest }: any) => <div {...rest}>{children}</div>,
  AvatarImage: (props: any) => <img {...props} />,
  AvatarFallback: ({ children, ...rest }: any) => <span {...rest}>{children}</span>,
}));

// TopbarSlot renders via createPortal against a target AppLayout owns. The
// mocked AppLayout above never supplies that target, so stub TopbarSlot to
// render its children inline: the Save button and "Saved." text live there.
vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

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

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const { mockSetUserPref, useAuthMock, posthogCapture, refreshUserMock } = vi.hoisted(() => ({
  mockSetUserPref: vi.fn().mockResolvedValue(undefined),
  useAuthMock: vi.fn(),
  posthogCapture: vi.fn(),
  refreshUserMock: vi.fn().mockResolvedValue(undefined),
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
  currentWorkspace: { id: "w1", name: "Acme", onboardingCompleted: true, role: "owner" },
  accessToken: "test-token",
  refreshUser: refreshUserMock,
};

beforeEach(() => {
  mockSetUserPref.mockClear();
  posthogCapture.mockClear();
  refreshUserMock.mockClear();
  useAuthMock.mockReset();
  useAuthMock.mockReturnValue(baseAuth);
});

// Import Settings AFTER all mocks are declared.
import Settings from "./Settings";

function renderSettings(path: string) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const { hook } = memoryLocation({ path });
  return render(
    <QueryClientProvider client={qc}>
      <Router hook={hook}>
        <Settings />
      </Router>
    </QueryClientProvider>,
  );
}

// Same stub as AppLayout.test.tsx / PublicNavbar.test.tsx. jsdom doesn't
// implement matchMedia. Settings.tsx's phone-nav hook falls back to
// isPhone=false when matchMedia is unavailable at all (the other tests in
// this file never call this, matching the desktop path).
function stubMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches, media: q, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
}

describe("Settings > Profile (6.10, E12, G15.4)", () => {
  it("lists two groups with profile first and integrations under workspace", async () => {
    renderSettings("/settings?section=profile");
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    const ids = within(nav).getAllByRole("link").map((l) => l.getAttribute("data-testid"));
    expect(ids.slice(0, 3)).toEqual(["settings-nav-profile", "settings-nav-notifications", "settings-nav-security"]);
    expect(ids).toContain("settings-nav-integrations");
    expect(within(nav).getByText("ACCOUNT")).toBeInTheDocument();
    expect(within(nav).getByText("WORKSPACE")).toBeInTheDocument();
  });

  it("gives the profile avatar image an accessible alt (a11y audit 2026-09-08)", async () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      user: { ...baseAuth.user, avatarUrl: "https://x.test/me.png" },
    });
    renderSettings("/settings?section=profile");
    await screen.findByRole("heading", { level: 1, name: "Your profile" });
    expect(screen.getByRole("img", { name: "Test User" })).toBeInTheDocument();
  });

  it("renders the identity fields with visible labels and a disabled Save until dirty", async () => {
    renderSettings("/settings?section=profile");
    expect(await screen.findByRole("heading", { level: 1, name: "Your profile" })).toBeInTheDocument();
    for (const label of ["First name", "Last name", "Job title", "Email"]) expect(screen.getByLabelText(label)).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Job title"), { target: { value: "Head of product" } });
    expect(save).toBeEnabled();
  });

  it("lead and help lines are 16px ink-2 prose, not captions (G15.3)", async () => {
    // `.caption` (13px, --ink-3) is for timestamps, counts and metadata, and
    // the design's own setrow help lines; a lead paragraph under a headline is
    // prose at --step-0.
    renderSettings("/settings?section=profile");
    await screen.findByRole("heading", { level: 1, name: "Your profile" });
    const lead = screen.getByText("How you appear on objectives, check-ins and decisions.");
    expect(lead).toHaveClass("text-(--ink-2)");
    expect(lead).not.toHaveClass("caption");
  });

  it("saves the profile fields", async () => {
    const seen: unknown[] = [];
    // Brief's literal handler targeted /api/auth/profile; Settings.tsx
    // actually PATCHes /api/auth/me (grepped at the real call site), using
    // the real path here.
    server.use(http.patch("/api/auth/me", async ({ request }) => { seen.push(await request.json()); return HttpResponse.json({ success: true, data: {} }); }));
    renderSettings("/settings?section=profile");
    fireEvent.change(await screen.findByLabelText("Job title"), { target: { value: "Head of product" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(seen[0]).toMatchObject({ jobTitle: "Head of product" }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("profile save failure: shows an alert-drift line, keeps the typed value (6a, Task 18 fix)", async () => {
    server.use(
      http.patch("/api/auth/me", () => HttpResponse.json({ error: "Server exploded" }, { status: 500 })),
    );
    renderSettings("/settings?section=profile");
    const jobTitle = await screen.findByLabelText("Job title");
    fireEvent.change(jobTitle, { target: { value: "Head of product" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server exploded");
    expect(jobTitle).toHaveValue("Head of product");
  });

  it("offers a native section picker on phones", async () => {
    stubMatchMedia(true);
    renderSettings("/settings?section=profile");
    const select = await screen.findByRole("combobox", { name: "Section" });
    expect(within(select).getAllByRole("group").map((g) => g.getAttribute("label"))).toEqual(["ACCOUNT", "WORKSPACE"]);
  });

  // Measured at 393px: the topbar leaves ~73px for the slot next to the team
  // switcher, so "Save changes" wrapped to two lines (44px tall). Phones get
  // "Save". And the page's full-bleed `-m-8` was written against the desktop
  // `p-8` wrapper; the phone wrapper is `p-4`, so it overflowed by 16px.
  it("on phones: the Save button reads \"Save\" and the full-bleed margin matches the p-4 wrapper", async () => {
    stubMatchMedia(true);
    const { container } = renderSettings("/settings?section=profile");
    expect(await screen.findByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(container.querySelector(".overflow-hidden.flex-col")).toHaveClass("-m-4", "md:-m-8");
  });

  it("general keeps the workspace fields and no identity fields (regression)", async () => {
    renderSettings("/settings?section=general");
    expect(await screen.findByLabelText("Workspace name")).toBeInTheDocument();
    expect(screen.queryByLabelText("Job title")).toBeNull();
  });

  it("connected sources links to /integrations", async () => {
    server.use(
      http.get("/api/workspaces/w1/integrations", () => HttpResponse.json({ success: true, data: [] })),
    );
    renderSettings("/settings?section=integrations");
    expect(await screen.findByRole("link", { name: "Manage sources" })).toHaveAttribute("href", "/integrations");
  });
});

describe("Settings > Task 18 (spec 6.10, 6.11, G2)", () => {
  it.runIf(isCloud)("general: serif headline, setrows with labels, no cards (G2, G12)", async () => {
    // Forces the desktop sub-nav deterministically: an earlier test in this
    // file (the phone-picker test) stubs window.matchMedia globally with no
    // afterEach reset, so test order alone would otherwise decide whether
    // this sees the desktop <aside> (with the plan .card) or the phone
    // <select>.
    stubMatchMedia(false);
    renderSettings("/settings?section=general");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "How Pace watches, and who sees what.",
    );
    expect(screen.getByLabelText("Workspace name")).toBeInTheDocument();
    // The plan card in the sub-nav is the one .card on the whole page.
    expect(document.querySelectorAll(".card").length).toBe(1);
  });

  it("connected sources: the empty sentence when no integrations are active", async () => {
    server.use(
      http.get("/api/workspaces/w1/integrations", () => HttpResponse.json({ success: true, data: [] })),
    );
    renderSettings("/settings?section=integrations");
    expect(await screen.findByText(/No sources yet\. Pace reads more with each one\./)).toBeInTheDocument();
  });
});
