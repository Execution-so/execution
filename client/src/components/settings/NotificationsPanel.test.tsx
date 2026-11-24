import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

// Hoisted shared mock — see client/src/test/framer-motion-mock.ts.
vi.mock("framer-motion", async (importOriginal) => {
  const { buildFramerMotionMock } = await import("@/test/framer-motion-mock");
  return buildFramerMotionMock(await importOriginal());
});

// useUserPrefs is mocked per-test to control notificationsNudgeDismissedAt.
// Code-review I2 (Task 5): use `satisfies UserPrefs` so adding a new pref to
// the type breaks this test at type-check time, instead of silently masking
// integration bugs the way `as any` would.
import type { UserPrefs } from "@/hooks/use-user-prefs";
const mockSetPref = vi.fn();
const mockUserPrefs = {
  prefs: {
    tourCompletedAt: null,
    density: null,
    defaultView: null,
    timezone: null,
    lastVisitDismissedAt: null,
    notificationsNudgeDismissedAt: null,
    coachmarksSeen: {},
  } as UserPrefs, // `as` widens the literals so test 6 can reassign string; missing-key errors still surface at construction.
  setPref: mockSetPref,
  isPending: false,
};
vi.mock("@/hooks/use-user-prefs", () => ({
  useUserPrefs: () => mockUserPrefs,
}));

// A spy where the edition has an upgrade prompt; null stays null (the free edition).
const openUpgrade = vi.hoisted(() => vi.fn());
vi.mock("@/edition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/edition")>();
  return { ...actual, openUpgrade: actual.openUpgrade ? openUpgrade : null };
});

import { renderWithProviders, isCloud } from "@/test/test-utils";

// Agent Actions (1), Watches (1) and Billing & Usage (2): rows the free edition does not list.
const CLOUD_ONLY_TYPES = isCloud ? 0 : 4;
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { NotificationsPanel } from "./NotificationsPanel";

function render(ui: ReactElement) {
  return renderWithProviders(ui, { withAuth: true, queryClient: makeTestClient() });
}

/** The viewer's seat in the workspace, and what its plan switches on. */
function asMember(role: string, features?: Record<string, boolean>) {
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u1", email: "u@x.com", fullName: "U" },
        workspaces: [{ id: "w1", name: "Acme", role, subscriptionTier: "pro", features }],
      } }),
    ),
  );
}
const emailSwitchOf = (type: string) =>
  screen.getByTestId(`notification-row-${type}`).querySelector("[data-testid='email-switch']") as HTMLElement;

beforeEach(() => {
  mockSetPref.mockClear();
  mockUserPrefs.prefs.notificationsNudgeDismissedAt = null;
  // AuthProvider only fetches /api/auth/me when an accessToken is present in
  // localStorage. Set one so withAuth: true actually populates `user`.
  localStorage.setItem("accessToken", "test-token");
  // Default MSW handlers
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u1", email: "u@x.com", fullName: "U" },
        workspaces: [],
      } }),
    ),
    http.get("/api/notifications/preferences/all", () =>
      HttpResponse.json({ success: true, data: {
        preferences: [
          {
            notificationType: "kr_at_risk",
            emailEnabled: true,
            inAppEnabled: true,
            frequency: "realtime",
          },
        ],
      } }),
    ),
  );
});

afterEach(() => {
  localStorage.clear();
});

describe("NotificationsPanel", () => {
  it("renders the notification categories", async () => {
    render(<NotificationsPanel />);
    expect(await screen.findByText(/key results at risk/i)).toBeInTheDocument();
  });

  it("PATCHes when an Email switch is toggled", async () => {
    let body: any;
    server.use(
      http.patch("/api/notifications/preferences/kr_at_risk", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);
    const row = await screen.findByTestId("notification-row-kr_at_risk");
    const emailSwitch = row.querySelector("[data-testid='email-switch']") as HTMLElement;
    fireEvent.click(emailSwitch);
    await waitFor(() => expect(body).toMatchObject({ emailEnabled: false }));
  });

  // protects=the third paid moment: on a plan that sends no alert emails those switches read off and say why; Cloud opens the prompt from one;
  // fails_when=a switch reads on for an email the server never sends, saves a preference nothing honours, or the prompt opens for another feature.
  it("on a plan without alert emails, the alert email switches read off and open the upgrade prompt", async () => {
    openUpgrade.mockClear();
    let patched = false;
    server.use(
      http.get("/api/auth/me", () =>
        HttpResponse.json({ success: true, data: {
          user: { id: "u1", email: "u@x.com", fullName: "U" },
          workspaces: [{ id: "w1", name: "Acme", role: "owner", subscriptionTier: "free", features: { driftRadarAlerts: false } }],
        } }),
      ),
      http.patch("/api/notifications/preferences/kr_at_risk", () => {
        patched = true;
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);

    expect(await screen.findByTestId("alert-emails-off")).toHaveTextContent(
      "This workspace's plan sends no alert emails. These alerts still show in the app.",
    );
    const row = screen.getByTestId("notification-row-kr_at_risk");
    const emailSwitch = row.querySelector("[data-testid='email-switch']") as HTMLElement;
    expect(emailSwitch).toHaveAttribute("aria-checked", "false"); // the saved preference is on
    if (isCloud) {
      fireEvent.click(emailSwitch);
      expect(openUpgrade).toHaveBeenCalledWith("driftRadarAlerts");
    } else {
      expect(emailSwitch).toBeDisabled();
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patched).toBe(false);
    // Only the alert category is held back: another row's email switch still saves as before.
    let otherBody: unknown;
    server.use(
      http.patch("/api/notifications/preferences/mention", async ({ request }) => {
        otherBody = await request.json();
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    const other = screen.getByTestId("notification-row-mention").querySelector("[data-testid='email-switch']") as HTMLElement;
    fireEvent.click(other);
    await waitFor(() => expect(otherBody).toMatchObject({ emailEnabled: expect.any(Boolean) }));
    expect(openUpgrade).toHaveBeenCalledTimes(isCloud ? 1 : 0);
  });

  it("Mute all emails issues PATCH for every type (chunked)", async () => {
    const calls: string[] = [];
    server.use(
      http.patch("/api/notifications/preferences/:type", ({ params }) => {
        calls.push(params.type as string);
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /mute all email/i }));
    fireEvent.click(await screen.findByRole("button", { name: /yes, mute/i }));
    await waitFor(() => expect(calls.length).toBeGreaterThan(5));
  });

  // fails_when=a self-hosted server lists Agent Actions and Billing & Usage
  // rows that nothing in its edition ever sends
  it("lists the Agent Actions and Billing & Usage rows in Cloud only", async () => {
    render(<NotificationsPanel />);
    await screen.findByTestId("notification-row-mention");
    for (const type of ["agent_action_proposed", "watch_rule_fired", "token_budget_warning"]) {
      expect(screen.queryByTestId(`notification-row-${type}`) !== null).toBe(isCloud);
    }
    // fails_when=a row comes back for mail nothing sends
    for (const type of ["agent_action_completed", "agent_action_failed", "billing"]) {
      expect(screen.queryByTestId(`notification-row-${type}`)).toBeNull();
    }
    expect(screen.queryByText("Billing & Usage") !== null).toBe(isCloud);
  });

  // ── Eng-review additions (2026-05-03) ──

  it("muteAll partial failure: surfaces failed-row dot + Retry link", async () => {
    let callCount = 0;
    server.use(
      http.patch("/api/notifications/preferences/:type", () => {
        callCount++;
        if (callCount % 3 === 0) return HttpResponse.json({ error: "boom" }, { status: 500 });
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /mute all email/i }));
    fireEvent.click(await screen.findByRole("button", { name: /yes, mute/i }));
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /retry/i }).length).toBeGreaterThan(0);
    });
  });

  it("isMounted ref skips setState after unmount during muteAll", async () => {
    let resolveAll: () => void = () => {};
    const allDone = new Promise<void>((r) => {
      resolveAll = r;
    });
    server.use(
      http.patch("/api/notifications/preferences/:type", () =>
        allDone.then(() => HttpResponse.json({ success: true, data: {} })),
      ),
    );
    const { unmount } = render(<NotificationsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /mute all email/i }));
    fireEvent.click(await screen.findByRole("button", { name: /yes, mute/i }));
    unmount();
    resolveAll();
    // Test passes if no React act-warning fires (vitest treats console.error as
    // failure when component sets state after unmount).
  });

  it("PaceSays nudge stays dismissed when notificationsNudgeDismissedAt is set", async () => {
    mockUserPrefs.prefs.notificationsNudgeDismissedAt = "2026-01-01T00:00:00Z";
    render(<NotificationsPanel />);
    await screen.findByText(/key results at risk/i);
    expect(
      screen.queryByText(/Most teams keep at-risk-initiative emails on/i),
    ).not.toBeInTheDocument();
  });

  // ── C-1b backlog: state-aware mute-all copy ──

  it("mute-all dialog says 'Mute the remaining N…' when some prefs are already muted", async () => {
    // An owner: every email, the Friday digest included, is on until muted.
    asMember("owner");
    server.use(
      http.get("/api/notifications/preferences/all", () =>
        HttpResponse.json({ success: true, data: {
          // Two types pre-muted on email; everything else is default-enabled.
          preferences: [
            { notificationType: "kr_at_risk", emailEnabled: false, inAppEnabled: true, frequency: "realtime" },
            { notificationType: "mention", emailEnabled: false, inAppEnabled: true, frequency: "realtime" },
          ],
        } }),
      ),
    );
    render(<NotificationsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /mute all email/i }));
    expect(
      await screen.findByText(/Mute the remaining \d+ email notifications\?/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/2 are already muted/i),
    ).toBeInTheDocument();
  });

  it("disables 'Mute all email' when every email pref is already muted", async () => {
    // Build the full set of email-muted prefs by mirroring NOTIFICATION_CATEGORIES.
    // Hardcoding the type list here keeps the test stable against category re-orders;
    // when a new category is added the test should fail loudly (a NEW pref will be
    // unmuted by default and the button will not disable).
    const allTypes = [
      "invitation",
      "checkin_reminder",
      "kr_at_risk",
      "initiative_overdue",
      "initiative_blocked",
      "mention",
      "comment",
      "assignment",
      "pulse_insight",
      "pulse_urgent",
      "agent_action_proposed",
      "watch_rule_fired",
      "token_budget_warning",
      "token_budget_exhausted",
      "friday_digest",
    ];
    asMember("owner");
    server.use(
      http.get("/api/notifications/preferences/all", () =>
        HttpResponse.json({ success: true, data: {
          preferences: allTypes.map((notificationType) => ({
            notificationType,
            emailEnabled: false,
            inAppEnabled: true,
            frequency: "realtime",
          })),
        } }),
      ),
    );
    render(<NotificationsPanel />);
    // Wait for the panel to load — gives the query time to settle so muteCounts updates.
    await screen.findByText(/key results at risk/i);
    const allEmailMutedBtn = await screen.findByRole("button", {
      name: /All email notifications are already muted/i,
    });
    expect(allEmailMutedBtn).toBeDisabled();
    expect(allEmailMutedBtn).toHaveTextContent(/all email muted/i);
    // In-app side stays active because everything inApp is still default-enabled.
    expect(
      screen.getByRole("button", { name: /mute all in-app/i }),
    ).not.toBeDisabled();
  });

  // ── The Friday digest (plan row 2.6) ──

  // protects=the digest's default matches who the server mails: owners and admins unless they turn it off, anyone else only once they turn it on;
  // fails_when=the switch reads on for an editor the server will not mail, or shows an in-app half that switches nothing.
  it.each([
    ["owner", "true"],
    ["admin", "true"],
    ["editor", "false"],
    ["viewer", "false"],
  ])("the Friday digest row for a workspace %s reads %s until they choose, and has no in-app switch", async (role, checked) => {
    asMember(role);
    render(<NotificationsPanel />);
    await screen.findByTestId("notification-row-friday_digest");
    await waitFor(() => expect(emailSwitchOf("friday_digest")).toHaveAttribute("aria-checked", checked));
    expect(screen.getByTestId("notification-row-friday_digest").querySelector("[data-testid='inapp-switch']")).toBeNull();
    expect(screen.queryByTestId("friday-digest-off")).toBeNull();
  });

  it("a saved choice wins over the role, and switching the digest saves it", async () => {
    asMember("editor");
    let body: unknown;
    server.use(
      http.get("/api/notifications/preferences/all", () =>
        HttpResponse.json({ success: true, data: {
          preferences: [{ notificationType: "friday_digest", emailEnabled: true, inAppEnabled: true, frequency: "realtime" }],
        } }),
      ),
      http.patch("/api/notifications/preferences/friday_digest", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);
    await screen.findByTestId("notification-row-friday_digest");
    await waitFor(() => expect(emailSwitchOf("friday_digest")).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(emailSwitchOf("friday_digest"));
    await waitFor(() => expect(body).toEqual({ emailEnabled: false }));
  });

  // protects=on a plan with no digest, Cloud shows the row locked and opens the prompt for it; an edition with no plan to sell lists nothing;
  // fails_when=the switch saves a preference no digest will honour, the prompt names another feature, or a self-hosted install shows a dead row.
  it("on a plan without the digest: locked with the upgrade prompt on Cloud, not listed where there is no plan to offer", async () => {
    openUpgrade.mockClear();
    asMember("owner", { fridayDigest: false });
    const patched: string[] = [];
    server.use(
      http.patch("/api/notifications/preferences/:type", ({ params }) => {
        patched.push(params.type as string);
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);
    await screen.findByTestId("notification-row-kr_at_risk");
    await waitFor(() => expect(screen.getByText(/WORKSPACE · Acme/)).toBeInTheDocument());

    if (isCloud) {
      expect(screen.getByTestId("friday-digest-off")).toHaveTextContent("This workspace's plan sends no Friday digest.");
      expect(emailSwitchOf("friday_digest")).toHaveAttribute("aria-checked", "false");
      fireEvent.click(emailSwitchOf("friday_digest"));
      expect(openUpgrade).toHaveBeenCalledWith("fridayDigest");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(patched).toEqual([]);
    } else {
      expect(screen.queryByTestId("notification-row-friday_digest")).toBeNull();
      expect(screen.queryByText("Friday digest")).toBeNull();
      // Nor does "Mute all" reach a row that is not on screen.
      fireEvent.click(screen.getByRole("button", { name: /mute all email/i }));
      fireEvent.click(await screen.findByRole("button", { name: /yes, mute/i }));
      await waitFor(() => expect(patched).toHaveLength(14 - CLOUD_ONLY_TYPES));
      expect(patched).not.toContain("friday_digest");
    }
  });

  // The server saves a new preference row with email on unless told otherwise,
  // so an in-app mute sent for the digest would opt an editor in to the mail.
  // fails_when="Mute all in-app" writes a preference for the mail-only row
  it("Mute all email reaches the digest; Mute all in-app leaves it alone", async () => {
    asMember("editor");
    const patched: Array<[string, unknown]> = [];
    server.use(
      http.patch("/api/notifications/preferences/:type", async ({ params, request }) => {
        patched.push([params.type as string, await request.json()]);
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    render(<NotificationsPanel />);
    await screen.findByTestId("notification-row-friday_digest");

    fireEvent.click(screen.getByRole("button", { name: /mute all in-app/i }));
    fireEvent.click(await screen.findByRole("button", { name: /yes, mute/i }));
    await waitFor(() => expect(patched).toHaveLength(14 - CLOUD_ONLY_TYPES));
    expect(patched.map(([type]) => type)).not.toContain("friday_digest");

    patched.length = 0;
    fireEvent.click(await screen.findByRole("button", { name: /mute all email/i }));
    fireEvent.click(await screen.findByRole("button", { name: /yes, mute/i }));
    await waitFor(() => expect(patched).toHaveLength(15 - CLOUD_ONLY_TYPES));
    expect(patched).toContainEqual(["friday_digest", { emailEnabled: false }]);
  });
});
