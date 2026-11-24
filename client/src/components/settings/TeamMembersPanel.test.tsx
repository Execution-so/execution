import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";

// Hoisted shared mock — see client/src/test/framer-motion-mock.ts.
vi.mock("framer-motion", async (importOriginal) => {
  const { buildFramerMotionMock } = await import("@/test/framer-motion-mock");
  return buildFramerMotionMock(await importOriginal());
});

// Radix Avatar.Image only renders its <img> once a real image load event
// fires, which jsdom never does, so swap in a synchronous passthrough so the
// alt-text a11y fix (2026-09-08) is actually observable in this suite.
vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ children, ...rest }: any) => <div {...rest}>{children}</div>,
  AvatarImage: (props: any) => <img {...props} />,
  AvatarFallback: ({ children, ...rest }: any) => <span {...rest}>{children}</span>,
}));

import { renderWithProviders, isCloud } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { TeamMembersPanel } from "./TeamMembersPanel";

const wsId = "ws-1";

function render(ui: ReactElement) {
  return renderWithProviders(ui, { withAuth: true, queryClient: makeTestClient() });
}

function seedMembers(members: any[], invitations: any[] = []) {
  server.use(
    http.get(`/api/workspaces/${wsId}/members`, () => HttpResponse.json({ success: true, data: { members } })),
    http.get(`/api/workspaces/${wsId}/invitations`, () => HttpResponse.json({ success: true, data: { invitations } })),
    http.get(`/api/workspaces/${wsId}/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: [{ id: "t1", name: "Company", color: "#6366f1", isDefault: true }] } }),
    ),
    http.get(`/api/workspaces/${wsId}/join-requests`, () => {
      joinRequestsAsked = true;
      return HttpResponse.json({
        success: true,
        data: { domain: null, ownDomain: "x.com", canClaim: true, reason: null, requests: [], count: 0 },
      });
    }),
  );
}
let joinRequestsAsked = false;

beforeEach(() => {
  // AuthProvider only fetches /api/auth/me when an accessToken is present in
  // localStorage. Set one so withAuth: true actually populates `user`.
  localStorage.setItem("accessToken", "test-token");
  // Default /api/auth/me handler — most tests don't care about the user id.
  // Test 4 overrides this with a specific id.
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u-default", email: "default@x.com", fullName: "Default" },
        workspaces: [],
      } }),
    ),
  );
});

afterEach(() => {
  localStorage.clear();
});

describe("TeamMembersPanel", () => {
  // fails_when=Cloud admins lose the join requests card, or an editor's browser asks for the admin-only list
  it.runIf(isCloud)("shows admins the join requests card", async () => {
    seedMembers([{ id: "m1", userId: "u1", fullName: "Ada", email: "a@x.com", role: "editor", joinedAt: "", avatarUrl: null }]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    expect(await screen.findByText("Join requests")).toBeInTheDocument();
  });

  it("never asks for join requests for someone who is not an admin", async () => {
    joinRequestsAsked = false;
    seedMembers([{ id: "m1", userId: "u1", fullName: "Ada", email: "a@x.com", role: "editor", joinedAt: "", avatarUrl: null }]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin={false} />);
    await screen.findByText("Ada");
    expect(screen.queryByText("Join requests")).toBeNull();
    expect(joinRequestsAsked).toBe(false);
  });

  // fails_when=a member who is not an admin still asks for the pending invitations (the server answers 403)
  it("never asks for pending invitations for someone who is not an admin", async () => {
    let invitationsAsked = false;
    seedMembers([{ id: "m1", userId: "u1", fullName: "Ada", email: "a@x.com", role: "editor", joinedAt: "", avatarUrl: null }]);
    server.use(
      http.get(`/api/workspaces/${wsId}/invitations`, () => {
        invitationsAsked = true;
        return HttpResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
      }),
    );
    render(<TeamMembersPanel workspaceId={wsId} isAdmin={false} />);
    await screen.findByText("Ada");
    expect(invitationsAsked).toBe(false);
  });

  it("shows the empty state when there are no members and no invitations", async () => {
    seedMembers([]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    expect(await screen.findByText(/no teammates yet/i)).toBeInTheDocument();
  });

  it("gives a member's avatar image an accessible alt (a11y audit 2026-09-08)", async () => {
    seedMembers([
      { id: "m1", userId: "u1", fullName: "Ada Lovelace", email: "ada@x.com", role: "editor", joinedAt: new Date().toISOString(), avatarUrl: "https://x.test/ada.png" },
    ]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Ada Lovelace");
    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toBeInTheDocument();
  });

  it("renders members + a pending invitation", async () => {
    seedMembers(
      [{ id: "m1", userId: "u1", fullName: "Ada Lovelace", email: "ada@x.com", role: "editor", joinedAt: new Date().toISOString(), avatarUrl: null }],
      [{ id: "i1", email: "ada2@x.com", role: "viewer", expired: false, expiresAt: new Date(Date.now() + 86400000).toISOString(), createdAt: new Date().toISOString(), teamAssignments: null }],
    );
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    expect(await screen.findByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada2@x.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resend/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /revoke/i })).toBeInTheDocument();
  });

  it("calls DELETE invitation when Revoke is clicked + confirmed", async () => {
    let revoked = false;
    seedMembers(
      [],
      [{ id: "i1", email: "ada@x.com", role: "viewer", expired: false, expiresAt: "", createdAt: new Date().toISOString(), teamAssignments: null }],
    );
    server.use(
      http.delete(`/api/workspaces/${wsId}/invitations/i1`, () => {
        revoked = true;
        return HttpResponse.json({ success: true });
      }),
    );
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: /revoke/i }));
    fireEvent.click(await screen.findByRole("button", { name: /yes, revoke/i }));
    await waitFor(() => expect(revoked).toBe(true));
  });

  // Eng-review finding 1D: self-modify guard.
  it("admin viewing their own row does NOT see Role select or Remove", async () => {
    seedMembers([
      { id: "m1", userId: "u-self", fullName: "Me", email: "me@x.com", role: "admin", joinedAt: new Date().toISOString(), avatarUrl: null },
      { id: "m2", userId: "u-other", fullName: "Other Admin", email: "other@x.com", role: "admin", joinedAt: new Date().toISOString(), avatarUrl: null },
    ]);
    server.use(
      http.get("/api/auth/me", () => HttpResponse.json({ success: true, data: { user: { id: "u-self", email: "me@x.com", fullName: "Me" }, workspaces: [] } })),
    );
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Me");
    const selfRow = screen.getByText("me@x.com").closest("tr") as HTMLElement;
    expect(within(selfRow).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(selfRow).queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
    const otherRow = screen.getByText("other@x.com").closest("tr") as HTMLElement;
    expect(within(otherRow).getByRole("combobox")).toBeInTheDocument();
    expect(within(otherRow).getByRole("button", { name: /remove/i })).toBeInTheDocument();
  });

  it("non-admin sees no Invite/Revoke/Remove buttons", async () => {
    seedMembers(
      [{ id: "m1", userId: "u1", fullName: "Ada", email: "ada@x.com", role: "editor", joinedAt: new Date().toISOString(), avatarUrl: null }],
      [{ id: "i1", email: "ada2@x.com", role: "viewer", expired: false, expiresAt: "", createdAt: new Date().toISOString(), teamAssignments: null }],
    );
    render(<TeamMembersPanel workspaceId={wsId} isAdmin={false} />);
    await screen.findByText("Ada");
    expect(screen.queryByRole("button", { name: /invite/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /revoke/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });

  // ── Eng-review additions (2026-05-03) ──

  it("filters members by search query (case-insensitive)", async () => {
    seedMembers([
      { id: "m1", userId: "u1", fullName: "Ada Lovelace", email: "ada@x.com", role: "editor", joinedAt: new Date().toISOString(), avatarUrl: null },
      { id: "m2", userId: "u2", fullName: "Linus Torvalds", email: "linus@x.com", role: "admin", joinedAt: new Date().toISOString(), avatarUrl: null },
    ]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Ada Lovelace");
    fireEvent.change(screen.getByLabelText(/search members/i), { target: { value: "linus" } });
    expect(screen.queryByText("Ada Lovelace")).not.toBeInTheDocument();
    expect(screen.getByText("Linus Torvalds")).toBeInTheDocument();
  });

  // Only an owner makes admins; the server answers anyone else 403. /me here
  // lists no workspace, so the caller is not the owner.
  it("an admin's role picker offers no Admin for an editor, and keeps it for an admin", async () => {
    seedMembers([
      { id: "m1", userId: "u1", fullName: "Ada", email: "a@x.com", role: "editor", joinedAt: "", avatarUrl: null },
      { id: "m2", userId: "u2", fullName: "Linus", email: "l@x.com", role: "admin", joinedAt: "", avatarUrl: null },
    ]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    fireEvent.click(await screen.findByRole("combobox", { name: "Role for Ada" }));
    expect(await screen.findByRole("option", { name: "Viewer" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Admin" })).not.toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("option", { name: "Viewer" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("combobox", { name: "Role for Linus" }));
    expect(await screen.findByRole("option", { name: "Admin" })).toBeInTheDocument();
  });

  it("filters by role", async () => {
    seedMembers([
      { id: "m1", userId: "u1", fullName: "Ada", email: "a@x.com", role: "editor", joinedAt: "", avatarUrl: null },
      { id: "m2", userId: "u2", fullName: "Linus", email: "l@x.com", role: "admin", joinedAt: "", avatarUrl: null },
    ]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Ada");
    fireEvent.click(screen.getByRole("combobox", { name: /role filter/i }));
    fireEvent.click(screen.getByRole("option", { name: /admin/i }));
    expect(screen.queryByText("Ada")).not.toBeInTheDocument();
    expect(screen.getByText("Linus")).toBeInTheDocument();
  });

  it("sorts members alphabetically by fullName/email (Decision 9)", async () => {
    seedMembers([
      { id: "m1", userId: "u1", fullName: "Zoe", email: "zoe@x.com", role: "editor", joinedAt: "", avatarUrl: null },
      { id: "m2", userId: "u2", fullName: "Ada", email: "ada@x.com", role: "editor", joinedAt: "", avatarUrl: null },
      { id: "m3", userId: "u3", fullName: null, email: "marvin@x.com", role: "viewer", joinedAt: "", avatarUrl: null },
    ]);
    render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    const rows = await screen.findAllByRole("row");
    const dataRows = rows.slice(1); // skip thead
    const names = dataRows.map((r) => r.textContent || "");
    expect(names[0]).toMatch(/Ada/);
    expect(names[1]).toMatch(/marvin/);
    expect(names[2]).toMatch(/Zoe/);
  });

  it("renders SkeletonTableRow on initial load (no Loader2 spinner)", async () => {
    server.use(http.get(`/api/workspaces/${wsId}/members`, () => new Promise(() => {})));
    const { container } = render(<TeamMembersPanel workspaceId={wsId} isAdmin />);
    await waitFor(() => {
      expect(container.querySelectorAll("[data-testid='skeleton-table-row']").length).toBeGreaterThan(0);
    });
    expect(container.querySelector(".animate-spin")).not.toBeInTheDocument();
  });
});
