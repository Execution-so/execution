import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { TeammatesRail, type TeammateRow } from "./TeammatesRail";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const FIXTURE: TeammateRow[] = [
  {
    id: "u1",
    name: "Devon R.",
    role: "Lead",
    avatar: "#06B6D4",
    score: 78,
    delta: "+6",
    status: "on-track",
  },
  {
    id: "u2",
    name: "Mira K.",
    role: "Eng",
    avatar: "#FCA5A5",
    score: 84,
    delta: "+3",
    status: "on-track",
  },
  {
    id: "u3",
    name: "Sam T.",
    role: "Eng",
    avatar: "#FBBF24",
    score: 55,
    delta: "-9",
    status: "at-risk",
  },
];

describe("TeammatesRail", () => {
  it("renders the section with accessible name", () => {
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("region", { name: "Teammates" }),
    ).toBeInTheDocument();
  });

  it("renders one row per mate", () => {
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("teammates-rail-row")).toHaveLength(3);
  });

  it("renders name, role, score, and delta per row", () => {
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    expect(screen.getByText("Devon R.")).toBeInTheDocument();
    expect(screen.getByText("Lead")).toBeInTheDocument();
    const scores = screen.getAllByTestId("teammates-rail-score");
    expect(scores[0]).toHaveTextContent("78");
    expect(scores[2]).toHaveTextContent("55");
    const deltas = screen.getAllByTestId("teammates-rail-delta");
    expect(deltas[0]).toHaveTextContent("+6 WoW");
    expect(deltas[2]).toHaveTextContent("-9 WoW");
  });

  it("marks at-risk rows via data-status", () => {
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    const rows = screen.getAllByTestId("teammates-rail-row");
    expect(rows[0]).toHaveAttribute("data-status", "on-track");
    expect(rows[2]).toHaveAttribute("data-status", "at-risk");
  });

  it("renders the 'View all N' CTA wired to onViewAll", () => {
    const onViewAll = vi.fn();
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={onViewAll}
        onInvite={vi.fn()}
      />,
    );
    const cta = screen.getByTestId("rail-header-cta");
    expect(cta).toHaveTextContent("View all 14");
    fireEvent.click(cta);
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it("renders the explain link in the footer wired to onViewAll", () => {
    const onViewAll = vi.fn();
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={onViewAll}
        onInvite={vi.fn()}
      />,
    );
    const link = screen.getByTestId("teammates-rail-explain");
    fireEvent.click(link);
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it("renders the sub-header columns + footer when populated", () => {
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    expect(screen.getByTestId("teammates-rail-subheader")).toBeInTheDocument();
    expect(screen.getByTestId("teammates-rail-footer")).toBeInTheDocument();
  });

  it("uses a color-block avatar for hex colors", () => {
    renderWithProviders(
      <TeammatesRail
        mates={FIXTURE}
        totalCount={14}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    const avatars = screen.getAllByTestId("teammates-rail-avatar");
    // Hex avatar fixtures render as <div> not <img>
    expect(avatars[0].tagName.toLowerCase()).toBe("div");
  });

  it("uses an <img> avatar when a URL is provided", () => {
    renderWithProviders(
      <TeammatesRail
        mates={[
          { ...FIXTURE[0], avatar: "https://example.com/avatar.png" },
        ]}
        totalCount={1}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    const avatar = screen.getByTestId("teammates-rail-avatar");
    expect(avatar.tagName.toLowerCase()).toBe("img");
    expect(avatar).toHaveAttribute(
      "src",
      "https://example.com/avatar.png",
    );
  });

  it("renders the empty state + Invite CTA when mates is empty", () => {
    const onInvite = vi.fn();
    renderWithProviders(
      <TeammatesRail
        mates={[]}
        totalCount={0}
        onViewAll={vi.fn()}
        onInvite={onInvite}
      />,
    );
    expect(screen.getByTestId("teammates-rail-empty")).toBeInTheDocument();
    // totalCount === 0 now shows "No teammates yet." (D9.2 copy switch)
    expect(
      screen.getByText(/No teammates yet\./),
    ).toBeInTheDocument();
    const cta = screen.getByTestId("teammates-rail-invite-empty");
    fireEvent.click(cta);
    expect(onInvite).toHaveBeenCalledTimes(1);
  });

  it("does not render the 'View all' CTA when empty", () => {
    renderWithProviders(
      <TeammatesRail
        mates={[]}
        totalCount={0}
        onViewAll={vi.fn()}
        onInvite={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("rail-header-cta")).not.toBeInTheDocument();
  });
});

describe("TeammatesRail empty-state copy (REGRESSION D9.2)", () => {
  const noop = () => {};

  it("totalCount === 0 renders 'No teammates yet.'", () => {
    renderWithProviders(
      <TeammatesRail mates={[]} totalCount={0} onViewAll={noop} onInvite={noop} />,
    );
    expect(screen.getByText(/no teammates yet/i)).toBeInTheDocument();
  });

  it("totalCount === 1 renders 'You're flying solo' (preserved)", () => {
    renderWithProviders(
      <TeammatesRail mates={[]} totalCount={1} onViewAll={noop} onInvite={noop} />,
    );
    expect(screen.getByText(/flying solo/i)).toBeInTheDocument();
  });

  it("totalCount >= 2 with mates=[] renders 'No teammates with momentum yet.'", () => {
    renderWithProviders(
      <TeammatesRail mates={[]} totalCount={5} onViewAll={noop} onInvite={noop} />,
    );
    expect(screen.getByText(/no teammates with momentum/i)).toBeInTheDocument();
  });

  it("totalCount >= 2 with mates renders rows (not empty state)", () => {
    renderWithProviders(
      <TeammatesRail
        mates={[
          {
            id: "u_a",
            name: "Alice",
            role: "LEAD",
            avatar: "#000",
            score: 80,
            delta: "+2",
            status: "on-track",
          },
        ]}
        totalCount={3}
        onViewAll={noop}
        onInvite={noop}
      />,
    );
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.queryByText(/no teammates/i)).not.toBeInTheDocument();
  });
});

describe("TeammatesRail degraded banner (D6-revised)", () => {
  const noop = () => {};
  const mates: import("./TeammatesRail").TeammateRow[] = [
    {
      id: "u_a",
      name: "Alice",
      role: "LEAD",
      avatar: "#000",
      score: 80,
      delta: "+2",
      status: "on-track",
    },
  ];

  it("renders banner when `degraded` prop is supplied", () => {
    renderWithProviders(
      <TeammatesRail
        mates={mates}
        totalCount={3}
        degraded={{ sources: ["checkins", "pr_merges"] }}
        onViewAll={noop}
        onInvite={noop}
      />,
    );
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
  });

  it("does NOT render banner when `degraded` is undefined", () => {
    renderWithProviders(
      <TeammatesRail
        mates={mates}
        totalCount={3}
        onViewAll={noop}
        onInvite={noop}
      />,
    );
    expect(
      screen.queryByText(/temporarily unavailable/i),
    ).not.toBeInTheDocument();
  });
});

describe("TeammatesRail footer copy (D12)", () => {
  it("footer text reflects the honest scoring formula (D12)", () => {
    renderWithProviders(
      <TeammatesRail
        mates={[
          {
            id: "u_a",
            name: "Alice",
            role: "LEAD",
            avatar: "#000",
            score: 80,
            delta: "+2",
            status: "on-track",
          },
        ]}
        totalCount={3}
        onViewAll={() => {}}
        onInvite={() => {}}
      />,
    );
    expect(
      screen.getByText(/reflects check-in cadence.*initiative progress.*pr-merge activity/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/commit\/doc activity/i),
    ).not.toBeInTheDocument();
  });
});
