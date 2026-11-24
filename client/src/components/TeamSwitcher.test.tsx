/**
 * TeamSwitcher "All teams" entry (backlog: the roadmap and plan list show
 * only the active team, so an empty active team read as a lost roadmap).
 * activeTeamId === null already means "all teams" on every consumer; the
 * switcher just never offered it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const authState = {
  workspaceTeams: [
    { id: "t-1", name: "Company", color: "#8b5cf6", isDefault: true },
    { id: "t-2", name: "Engineering", color: "#10b981", isDefault: false },
  ],
  activeTeamId: null as string | null,
  setActiveTeamId: vi.fn(),
};

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => authState,
}));

import { TeamSwitcher } from "./TeamSwitcher";

beforeEach(() => {
  authState.activeTeamId = null;
  authState.setActiveTeamId.mockReset();
});

describe("TeamSwitcher", () => {
  it("labels the trigger 'All teams' when no team is active", () => {
    render(<TeamSwitcher />);

    expect(screen.getByRole("button")).toHaveTextContent("All teams");
  });

  it("caps the trigger width and hides the name on phones so the crumb slot keeps its room", () => {
    authState.activeTeamId = "t-2";
    render(<TeamSwitcher />);

    // jsdom does not lay out; the classes are the contract. A flex item with no
    // min-w-0 floors at its content width, so the child's truncate never fires.
    // Below sm the name goes screen-reader-only: at 393 the bar has 73px for
    // the page crumb next to a 128px "Company" trigger, and crumbs ran under it.
    expect(screen.getByRole("button")).toHaveClass("min-w-0", "max-w-64");
    expect(screen.getByText("Engineering")).toHaveClass("truncate", "max-sm:sr-only");
  });

  it("labels the trigger with the active team's name", () => {
    authState.activeTeamId = "t-2";
    render(<TeamSwitcher />);

    expect(screen.getByRole("button")).toHaveTextContent("Engineering");
  });

  it("offers an 'All teams' entry first and selecting it clears the active team", async () => {
    authState.activeTeamId = "t-2";
    const user = userEvent.setup();
    render(<TeamSwitcher />);

    await user.click(screen.getByRole("button"));
    const items = await screen.findAllByRole("menuitem");

    expect(items[0]).toHaveTextContent("All teams");
    expect(items.map((i) => i.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Company"), expect.stringContaining("Engineering")]),
    );

    await user.click(items[0]);
    expect(authState.setActiveTeamId).toHaveBeenCalledWith(null);
  });
});
