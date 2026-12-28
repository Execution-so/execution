import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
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

// A spy where the edition has an upgrade prompt; null stays null (the free edition).
const openUpgrade = vi.hoisted(() => vi.fn());
vi.mock("@/edition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/edition")>();
  return { ...actual, openUpgrade: actual.openUpgrade ? openUpgrade : null };
});

import { renderWithProviders, isCloud } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { settingsCopy } from "@/lib/copy/settings";
import { TeamsPanel } from "./TeamsPanel";

const wsId = "ws-test-1";

function render(ui: ReactElement) {
  return renderWithProviders(ui, { withAuth: true, queryClient: makeTestClient() });
}

const baseTeam = {
  workspaceId: wsId,
  parentTeamId: null,
  description: null,
  orderIndex: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const mockTeams = [
  { ...baseTeam, id: "t-1", name: "Company", color: "#8b5cf6", isDefault: true, memberCount: 4 },
  { ...baseTeam, id: "t-2", name: "Engineering", color: "#10b981", isDefault: false, memberCount: 3 },
];

beforeEach(() => {
  // AuthProvider only fetches /api/auth/me when an accessToken is present in
  // localStorage. Set one so withAuth: true actually populates `user`.
  localStorage.setItem("accessToken", "test-token");
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u-default", email: "default@x.com", fullName: "Default" },
        workspaces: [],
      } }),
    ),
    http.get(`/api/workspaces/${wsId}/teams`, () => HttpResponse.json({ success: true, data: { teams: mockTeams } })),
  );
});

afterEach(() => {
  localStorage.clear();
});

describe("TeamsPanel", () => {
  it("renders skeleton rows on initial load (not Loader2)", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/teams`, async () => {
        await new Promise((r) => setTimeout(r, 100));
        return HttpResponse.json({ success: true, data: { teams: mockTeams } });
      }),
    );
    const { container } = render(<TeamsPanel workspaceId={wsId} isAdmin />);
    // SkeletonTableRow uses data-testid="skeleton-table-row"
    expect(
      container.querySelectorAll('[data-testid="skeleton-table-row"]').length,
    ).toBeGreaterThan(0);
  });

  it("renders team list with color dots and member counts", async () => {
    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    expect(await screen.findByText("Engineering")).toBeInTheDocument();
    expect(await screen.findByText("3 members")).toBeInTheDocument();
  });

  it("gives a team member's avatar image an accessible alt (a11y audit 2026-09-08)", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/members`, () =>
        HttpResponse.json({ success: true, data: {
          members: [{ id: "m1", userId: "u1", fullName: "Ada Lovelace", email: "ada@x.com", role: "editor" }],
        } }),
      ),
      http.get(`/api/workspaces/${wsId}/teams/t-1/members`, () =>
        HttpResponse.json({ success: true, data: {
          members: [{ userId: "u1", fullName: "Ada Lovelace", email: "ada@x.com", role: "editor", avatarUrl: "https://x.test/ada.png" }],
        } }),
      ),
    );
    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Manage members of Company" }));
    expect(await screen.findByRole("img", { name: "Ada Lovelace" })).toBeInTheDocument();
  });

  // fails_when=a lead can promote an agent or take it off its only team from Teams (decision 0015)
  it("shows an agent member tagged, with no role or remove control", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/teams/t-1/members`, () =>
        HttpResponse.json({ success: true, data: {
          members: [
            { userId: "u1", fullName: "Ada Lovelace", email: "ada@x.com", role: "editor", avatarUrl: null, kind: "person" },
            { userId: "ag1", fullName: "Claude Code", email: "agent-ag1@agents.invalid", role: "editor", avatarUrl: null, kind: "agent" },
          ],
        } }),
      ),
    );
    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Manage members of Company" }));
    expect(await screen.findByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText(settingsCopy.cards.agents.tag)).toBeInTheDocument();
    expect(screen.queryByText("agent-ag1@agents.invalid")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Role for Claude Code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Claude Code from team" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Ada Lovelace from team" })).toBeInTheDocument();
  });

  it("hides Create button for non-admins", async () => {
    render(<TeamsPanel workspaceId={wsId} isAdmin={false} />);
    // Wait for at least one team to render so we know data has loaded.
    await screen.findByText("Engineering");
    expect(screen.queryByRole("button", { name: /create team/i })).toBeNull();
  });

  // protects=the second paid moment: at the plan's team count Cloud opens the upgrade prompt for teams, and the free edition says the plan is full;
  // fails_when=the create dialog still opens at the limit (the server refuses the save), the prompt opens with no reason, or the free edition shows a button that leads nowhere.
  it("at the plan's team limit, says so and turns Create into the upgrade prompt", async () => {
    openUpgrade.mockClear();
    render(<TeamsPanel workspaceId={wsId} isAdmin maxTeams={2} />);
    expect(await screen.findByTestId("team-limit-note")).toHaveTextContent("This workspace's plan has 2 teams.");
    if (isCloud) {
      fireEvent.click(screen.getByRole("button", { name: /create team/i }));
      expect(openUpgrade).toHaveBeenCalledWith("teams");
    } else {
      expect(screen.queryByRole("button", { name: /create team/i })).toBeNull();
    }
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // fails_when=a plan with room left is treated as full, or an unlimited plan (-1) shows a limit
  it.each([[3], [-1]])("below the limit (maxTeams %s), Create opens the dialog and no limit shows", async (maxTeams) => {
    openUpgrade.mockClear();
    render(<TeamsPanel workspaceId={wsId} isAdmin maxTeams={maxTeams} />);
    await screen.findByText("Engineering");
    expect(screen.queryByTestId("team-limit-note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /create team/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(openUpgrade).not.toHaveBeenCalled();
  });

  // fails_when=a one-team plan with only the default team invites a first team it cannot have
  it("a one-team plan with only the default team says the plan has one team", async () => {
    openUpgrade.mockClear();
    server.use(http.get(`/api/workspaces/${wsId}/teams`, () => HttpResponse.json({ success: true, data: { teams: [mockTeams[0]] } })));
    render(<TeamsPanel workspaceId={wsId} isAdmin maxTeams={1} />);
    expect(await screen.findByText("This workspace's plan has one team.")).toBeInTheDocument();
    if (isCloud) {
      fireEvent.click(screen.getByRole("button", { name: "Create your first team" }));
      expect(openUpgrade).toHaveBeenCalledWith("teams");
    } else {
      expect(screen.queryByRole("button", { name: "Create your first team" })).toBeNull();
    }
  });

  it("shows pace-voiced empty state when only Company team exists", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/teams`, () =>
        HttpResponse.json({ success: true, data: { teams: [mockTeams[0]] } }),
      ),
    );
    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    expect(
      await screen.findByText(/don't have any teams beyond Company yet/i),
    ).toBeInTheDocument();
  });

  it("Default badge appears on Company team only", async () => {
    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Engineering");
    const badges = await screen.findAllByText(/^default$/i);
    expect(badges).toHaveLength(1);
  });

  it("shows a Manage members button for admins on each team", async () => {
    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Engineering");
    // One Manage button per team (Company + Engineering = 2).
    const manageButtons = await screen.findAllByRole("button", {
      name: /manage members of/i,
    });
    expect(manageButtons).toHaveLength(2);
  });

  it("Manage expander toggles open and closed when clicked", async () => {
    // The expander mounts a TeamMemberManager which calls
    // useTeamMembers + useWorkspaceMembers. Mock both endpoints so the
    // expansion doesn't error.
    server.use(
      http.get(`/api/workspaces/${wsId}/members`, () =>
        HttpResponse.json({ success: true, data: { members: [] } }),
      ),
      http.get(`/api/workspaces/${wsId}/teams/t-2/members`, () =>
        HttpResponse.json({ success: true, data: { members: [] } }),
      ),
    );
    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();

    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    await screen.findByText("Engineering");

    const manageBtn = await screen.findByRole("button", {
      name: /manage members of engineering/i,
    });
    expect(manageBtn).toHaveAttribute("aria-expanded", "false");

    await user.click(manageBtn);

    // After click, button label flips to "Hide members of …" with
    // aria-expanded=true.
    const hideBtn = await screen.findByRole("button", {
      name: /hide members of engineering/i,
    });
    expect(hideBtn).toHaveAttribute("aria-expanded", "true");

    await user.click(hideBtn);
    const reopenBtn = await screen.findByRole("button", {
      name: /manage members of engineering/i,
    });
    expect(reopenBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("hides Manage members button for non-admins", async () => {
    render(<TeamsPanel workspaceId={wsId} isAdmin={false} />);
    await screen.findByText("Engineering");
    expect(
      screen.queryByRole("button", { name: /manage members of/i }),
    ).toBeNull();
  });

  // ── C-1c color picker keyboard nav (WCAG 2.1.1) ──

  it("color picker arrow keys move aria-checked between radios", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();

    render(<TeamsPanel workspaceId={wsId} isAdmin />);
    // Open the create dialog so the color radiogroup mounts.
    const createBtn = await screen.findByRole("button", { name: /create team/i });
    await user.click(createBtn);

    const group = await screen.findByRole("radiogroup");
    const radios = group.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    expect(radios.length).toBeGreaterThan(1);

    // The first radio is selected on dialog open (formColor reset to TEAM_COLORS[0]).
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
    expect(radios[1].getAttribute("aria-checked")).toBe("false");

    // ArrowRight moves selection to the next radio.
    radios[0].focus();
    await user.keyboard("{ArrowRight}");
    expect(radios[0].getAttribute("aria-checked")).toBe("false");
    expect(radios[1].getAttribute("aria-checked")).toBe("true");

    // ArrowLeft wraps to the previous (here: back to index 0).
    await user.keyboard("{ArrowLeft}");
    expect(radios[0].getAttribute("aria-checked")).toBe("true");

    // End jumps to last; Home jumps back to first.
    await user.keyboard("{End}");
    expect(radios[radios.length - 1].getAttribute("aria-checked")).toBe("true");
    await user.keyboard("{Home}");
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
  });
});
