import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { InitiativeHero } from "./InitiativeHero";
import { TopbarSlotProvider } from "@/components/shell/TopbarSlot";

function renderHero(props: React.ComponentProps<typeof InitiativeHero>) {
  return render(
    <TopbarSlotProvider target={null}>
      <InitiativeHero {...props} />
    </TopbarSlotProvider>,
  );
}

const baseProps = {
  initiative: {
    id: "i1",
    title: "Improve trial→paid conversion",
    description: null,
    status: "in_progress" as const,
    endDate: "2026-04-30",
    blockerReason: null,
  },
  kr: { id: "k1", title: "Trial→paid 8%" },
  owner: { id: "u1", fullName: "Dana Lee", avatarUrl: null },
  assignees: [{ userId: "u2", fullName: "Zaid", avatarUrl: null }],
  onOpenAssigneePicker: vi.fn(),
  onOpenOwnerPopover: vi.fn(),
  onOpenKrSlideOver: vi.fn(),
  onOpenKebab: vi.fn(),
};

describe("InitiativeHero", () => {
  // Measured at 393px: with no truncation the crumb wrapped one word per
  // line (7 lines, 140px tall) inside the 56px topbar. The crumb truncates
  // with CSS (`min-w-0` wrapper + `truncate` span) and carries the full title.
  it("topbar crumb: full title, CSS-truncated inside a shrinkable wrapper", () => {
    const target = document.createElement("div");
    document.body.appendChild(target);
    const longTitle = "Launch targeted conversion campaigns for high-intent segments across every region";
    render(
      <TopbarSlotProvider target={target}>
        <InitiativeHero {...baseProps} initiative={{ ...baseProps.initiative, title: longTitle }} />
      </TopbarSlotProvider>,
    );
    const crumb = within(target).getByText(longTitle);
    expect(crumb).toHaveClass("truncate");
    expect(crumb.parentElement).toHaveClass("min-w-0");
    target.remove();
  });

  it("renders the title and the status pill with UI label", () => {
    renderHero(baseProps);
    expect(screen.getByText("Improve trial→paid conversion")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument(); // not "in_progress"
  });

  it("status pill is the focal point (test by data-testid on the pill)", () => {
    renderHero(baseProps);
    expect(screen.getByTestId("initiative-status-pill")).toBeInTheDocument();
  });

  it("renders KR chip linking to KR slide-over", () => {
    renderHero(baseProps);
    fireEvent.click(screen.getByText(/Trial→paid 8%/));
    expect(baseProps.onOpenKrSlideOver).toHaveBeenCalled();
  });

  it("renders due chip and applies overdue color when past endDate", () => {
    renderHero({ ...baseProps, initiative: { ...baseProps.initiative, endDate: "2020-01-01" } });
    const chip = screen.getByTestId("initiative-due-chip");
    expect(chip.getAttribute("data-state")).toBe("overdue");
  });

  it("renders blocker chip when status=blocked AND blockerReason set", () => {
    renderHero({
      ...baseProps,
      initiative: { ...baseProps.initiative, status: "blocked", blockerReason: "API rate limited" },
    });
    expect(screen.getByText("API rate limited")).toBeInTheDocument();
  });

  it("does NOT render blocker chip when status=blocked but blockerReason null", () => {
    renderHero({
      ...baseProps,
      initiative: { ...baseProps.initiative, status: "blocked", blockerReason: null },
    });
    expect(screen.queryByTestId("initiative-blocker-chip")).not.toBeInTheDocument();
  });

  it("AvatarStack click opens assignee picker", () => {
    renderHero(baseProps);
    fireEvent.click(screen.getByTestId("initiative-avatar-stack"));
    expect(baseProps.onOpenAssigneePicker).toHaveBeenCalled();
  });

  it("renders the description when present", () => {
    renderHero({
      ...baseProps,
      initiative: {
        ...baseProps.initiative,
        description: "Lock in the new pricing curve before the Q2 board review.",
      },
    });
    expect(screen.getByTestId("initiative-description")).toHaveTextContent(
      "Lock in the new pricing curve before the Q2 board review.",
    );
  });

  it("does NOT render description when null", () => {
    renderHero(baseProps);
    expect(screen.queryByTestId("initiative-description")).not.toBeInTheDocument();
  });

  it("does NOT render description when empty/whitespace string", () => {
    renderHero({
      ...baseProps,
      initiative: { ...baseProps.initiative, description: "   " },
    });
    expect(screen.queryByTestId("initiative-description")).not.toBeInTheDocument();
  });
});
