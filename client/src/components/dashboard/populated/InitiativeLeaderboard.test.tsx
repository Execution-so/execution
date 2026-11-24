import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import {
  InitiativeLeaderboard,
  type LeaderboardInitiative,
} from "./InitiativeLeaderboard";

const FIXTURE: LeaderboardInitiative[] = [
  {
    id: "i1",
    rank: 1,
    title: "Launch new dynamic pricing engine",
    progress: 78,
    momentum: 18,
    status: "in_progress",
    teamLabel: "Eng",
  },
  {
    id: "i2",
    rank: 2,
    title: "Hire and onboard 6 engineers",
    progress: 67,
    momentum: 12,
    status: "in_progress",
    teamLabel: "Ops",
  },
  {
    id: "i3",
    rank: 3,
    title: "AI assistant beta - phase 2",
    progress: 64,
    momentum: 8,
    status: "at_risk",
    teamLabel: "Eng",
  },
  {
    id: "i4",
    rank: 4,
    title: "Decide on LLM provider",
    progress: 35,
    momentum: -12,
    status: "blocked",
    teamLabel: "Eng",
  },
];

describe("InitiativeLeaderboard", () => {
  it("renders the card title", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={() => undefined}
        initiatives={FIXTURE}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Top initiatives" }),
    ).toBeInTheDocument();
  });

  it("renders one row per initiative with padded ranks", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={() => undefined}
        initiatives={FIXTURE}
      />,
    );
    const rows = screen.getAllByTestId("initiative-leaderboard-row");
    expect(rows).toHaveLength(4);
    const ranks = screen.getAllByTestId("initiative-leaderboard-rank");
    expect(ranks[0]).toHaveTextContent("01");
    expect(ranks[1]).toHaveTextContent("02");
    expect(ranks[2]).toHaveTextContent("03");
    expect(ranks[3]).toHaveTextContent("04");
  });

  it("shows progress + momentum in each row", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={() => undefined}
        initiatives={FIXTURE}
      />,
    );
    const momentums = screen.getAllByTestId("initiative-leaderboard-momentum");
    expect(momentums[0]).toHaveTextContent("+18 mom.");
    expect(momentums[3]).toHaveTextContent("-12 mom.");
  });

  it("marks the active mode tab via aria-selected", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="progress"
        onModeChange={() => undefined}
        initiatives={FIXTURE}
      />,
    );
    expect(screen.getByTestId("leaderboard-mode-momentum")).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByTestId("leaderboard-mode-progress")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByTestId("leaderboard-mode-at_risk")).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("fires onModeChange with the right enum on tab click", () => {
    const onModeChange = vi.fn();
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={onModeChange}
        initiatives={FIXTURE}
      />,
    );
    fireEvent.click(screen.getByTestId("leaderboard-mode-progress"));
    expect(onModeChange).toHaveBeenLastCalledWith("progress");
    fireEvent.click(screen.getByTestId("leaderboard-mode-at_risk"));
    expect(onModeChange).toHaveBeenLastCalledWith("at_risk");
    fireEvent.click(screen.getByTestId("leaderboard-mode-momentum"));
    expect(onModeChange).toHaveBeenLastCalledWith("momentum");
  });

  it("renders empty state when initiatives is empty", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={() => undefined}
        initiatives={[]}
      />,
    );
    expect(screen.getByTestId("initiative-leaderboard-empty")).toBeInTheDocument();
    expect(
      screen.getByText(
        /No initiatives launched yet\. Define one inside a Plan to populate the leaderboard\./,
      ),
    ).toBeInTheDocument();
  });

  it("still renders mode tabs even in the empty state", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={() => undefined}
        initiatives={[]}
      />,
    );
    // tabs are part of header chrome and always visible
    expect(screen.getByTestId("leaderboard-mode-momentum")).toBeInTheDocument();
    expect(screen.getByTestId("leaderboard-mode-progress")).toBeInTheDocument();
    expect(screen.getByTestId("leaderboard-mode-at_risk")).toBeInTheDocument();
  });

  it("wears the editorial kit: .card frame, rulehead h2, .seg tabs, .row rows, stamps, bars; the bar fill width is the only inline style", () => {
    const { container } = renderWithProviders(
      <InitiativeLeaderboard
        mode="progress"
        onModeChange={() => undefined}
        initiatives={FIXTURE}
      />,
    );
    const root = screen.getByTestId("initiative-leaderboard");
    expect(root.classList.contains("card")).toBe(true);
    expect(container.querySelectorAll("[style]")).toHaveLength(FIXTURE.length);
    for (const el of Array.from(container.querySelectorAll<HTMLElement>("[style]"))) {
      expect(el).toHaveAttribute("data-testid", "initiative-leaderboard-progress-fill");
      expect(el.getAttribute("style")).toMatch(/^width: \d+%;$/);
    }
    const h2 = screen.getByRole("heading", { level: 2, name: "Top initiatives" });
    expect(h2.parentElement?.classList.contains("rulehead")).toBe(true);
    const tablist = screen.getByRole("tablist", { name: "Sort initiatives by" });
    expect(tablist.classList.contains("seg")).toBe(true);
    expect(screen.getByTestId("leaderboard-mode-progress").classList.contains("sel")).toBe(true);
    expect(screen.getByTestId("leaderboard-mode-momentum").classList.contains("sel")).toBe(false);
    const rows = screen.getAllByTestId("initiative-leaderboard-row");
    for (const r of rows) expect(r.classList.contains("row")).toBe(true);
    // Phones: three columns, the progress block drops under the title.
    // md and up: the four-column grid.
    expect(rows[0].className).toMatch(/\bgrid-cols-\[28px_minmax\(0,1fr\)_auto\]/);
    expect(rows[0].className).toMatch(/\bmd:grid-cols-\[28px_minmax\(0,1fr\)_90px_minmax\(0,1fr\)\]/);
    const progressBlock = rows[0].querySelector(".bar")?.parentElement;
    expect(progressBlock?.className).toMatch(/\bcol-start-2 col-span-2 md:col-start-auto md:col-span-1\b/);
    const fills = screen.getAllByTestId("initiative-leaderboard-progress-fill");
    expect(fills[0].parentElement?.classList.contains("bar")).toBe(true);
    expect(fills[0].getAttribute("style")).toBe("width: 78%;");
    const statuses = screen.getAllByTestId("initiative-leaderboard-status");
    expect(statuses[0].className).toBe("stamp stamp-steady");
    expect(statuses[2].className).toBe("stamp stamp-caution");
    expect(statuses[3].className).toBe("stamp stamp-drift");
    const momentums = screen.getAllByTestId("initiative-leaderboard-momentum");
    expect(momentums[0].className).toContain("text-(--steady)");
    expect(momentums[3].className).toContain("text-(--drift)");
  });

  it("adds no .card class when frame is none (Momentum owns the frame)", () => {
    renderWithProviders(
      <InitiativeLeaderboard
        mode="momentum"
        onModeChange={() => undefined}
        initiatives={FIXTURE}
        frame="none"
      />,
    );
    expect(screen.getByTestId("initiative-leaderboard").classList.contains("card")).toBe(false);
  });

  it("maps every initiative status to a kit stamp tone, unknown to quiet", () => {
    const rows: LeaderboardInitiative[] = [
      { id: "a", rank: 1, title: "a", status: "completed" },
      { id: "b", rank: 2, title: "b", status: "behind" },
      { id: "c", rank: 3, title: "c", status: "not_started" },
      { id: "d", rank: 4, title: "d", status: "cancelled" },
      { id: "e", rank: 5, title: "e", status: "weird_one" },
    ];
    renderWithProviders(
      <InitiativeLeaderboard mode="momentum" onModeChange={() => undefined} initiatives={rows} />,
    );
    const statuses = screen.getAllByTestId("initiative-leaderboard-status");
    expect(statuses.map((s) => s.className)).toEqual([
      "stamp stamp-steady",
      "stamp stamp-drift",
      "stamp stamp-quiet",
      "stamp stamp-quiet",
      "stamp stamp-quiet",
    ]);
    expect(statuses[4]).toHaveTextContent("WEIRD ONE");
  });
});
