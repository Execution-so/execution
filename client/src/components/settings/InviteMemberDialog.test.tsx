import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { InviteMemberDialog } from "./InviteMemberDialog";

describe("InviteMemberDialog", () => {
  const baseProps = {
    open: true,
    onOpenChange: vi.fn(),
    onSubmit: vi.fn(),
    teams: [
      { id: "t1", name: "Company", color: "#6366f1", isDefault: true },
      { id: "t2", name: "Growth", color: "#10b981", isDefault: false },
    ],
    isPending: false,
    errorMessage: null,
    canInviteAdmin: true,
  };

  it("renders email + role + team assignments and calls onSubmit with the right shape", () => {
    const onSubmit = vi.fn();
    renderWithProviders(<InviteMemberDialog {...baseProps} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText(/colleague@/i), { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /send invitation/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "ada@example.com",
        role: "editor",
        teamAssignments: expect.arrayContaining([{ teamId: "t1", role: "editor" }]),
      }),
    );
  });

  it("disables Send while isPending", () => {
    renderWithProviders(<InviteMemberDialog {...baseProps} isPending />);
    expect(screen.getByRole("button", { name: /send invitation/i })).toBeDisabled();
  });

  it("renders the error message when provided", () => {
    renderWithProviders(<InviteMemberDialog {...baseProps} errorMessage="Email already invited" />);
    expect(screen.getByText(/email already invited/i)).toBeInTheDocument();
  });

  // ── Eng-review additions (2026-05-03) ──

  it("renders the team-assignment PaceSays nudge", () => {
    renderWithProviders(<InviteMemberDialog {...baseProps} />);
    expect(screen.getByText(/Pace nudges members based on their team's plans/i)).toBeInTheDocument();
  });

  it("Assign-team checkbox toggles in both directions", () => {
    // After C-1b shadcn `<Checkbox>` refactor: the row wrapper is purely a click-target;
    // role="checkbox" + aria-checked live on the shadcn Checkbox itself.
    // Keyboard activation (Space) is provided natively by the Radix button; click coverage
    // here exercises both directions of the underlying state machine.
    renderWithProviders(<InviteMemberDialog {...baseProps} />);
    const growthCheckbox = screen.getByRole("checkbox", { name: /Assign Growth/i });
    fireEvent.click(growthCheckbox);
    expect(growthCheckbox).toHaveAttribute("aria-checked", "true");
    fireEvent.click(growthCheckbox);
    expect(growthCheckbox).toHaveAttribute("aria-checked", "false");
  });

  it("clicking the team row toggles its checkbox", () => {
    // The wrapper is still a click-target so users don't have to hit the small checkbox glyph.
    renderWithProviders(<InviteMemberDialog {...baseProps} />);
    const growthCheckbox = screen.getByRole("checkbox", { name: /Assign Growth/i });
    expect(growthCheckbox).toHaveAttribute("aria-checked", "false");
    // Click the row text → wrapper onClick fires, toggling state. Checkbox itself stops
    // propagation so a direct checkbox click doesn't double-fire.
    fireEvent.click(screen.getByText("Growth"));
    expect(growthCheckbox).toHaveAttribute("aria-checked", "true");
  });

  // Only an owner may invite an admin; the server answers anyone else 403.
  it.each([
    [true, true],
    [false, false],
  ])("canInviteAdmin=%s offers Admin: %s", async (canInviteAdmin, shown) => {
    renderWithProviders(<InviteMemberDialog {...baseProps} canInviteAdmin={canInviteAdmin} />);
    fireEvent.click(screen.getByRole("combobox", { name: /workspace role/i }));
    expect(await screen.findByRole("option", { name: "Editor" })).toBeInTheDocument();
    expect(!!screen.queryByRole("option", { name: "Admin" })).toBe(shown);
  });
});
