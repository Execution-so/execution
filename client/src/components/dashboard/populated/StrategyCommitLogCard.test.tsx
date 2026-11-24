import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import {
  StrategyCommitLogCard,
  type StrategyCommit,
} from "./StrategyCommitLogCard";

const FIXTURE: StrategyCommit[] = [
  {
    id: "s1",
    sha: "a4f2b1",
    when: "today · 10:42",
    author: { id: "pace", name: "Pace", isPace: true },
    title: "Captured 3 new strategy commits from #leadership room",
    diff: "+3 commits · -0",
  },
  {
    id: "s2",
    sha: "9e7c0d",
    when: "yesterday",
    author: { id: "u1", name: "Mira K.", isPace: false },
    title: "Re-scoped GTM Q2 plan: drop SOC 2, ship EU GDPR first",
    diff: "+2 KRs · -1 KR",
  },
];

describe("StrategyCommitLogCard", () => {
  it("renders the card title", () => {
    renderWithProviders(<StrategyCommitLogCard commits={FIXTURE} />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Strategy commits" }),
    ).toBeInTheDocument();
  });

  it("renders one row per commit with sha, author, when, diff, and title", () => {
    renderWithProviders(<StrategyCommitLogCard commits={FIXTURE} />);
    expect(screen.getAllByTestId("strategy-commit-row")).toHaveLength(2);
    const shas = screen.getAllByTestId("strategy-commit-sha");
    expect(shas[0]).toHaveTextContent("a4f2b1");
    expect(shas[1]).toHaveTextContent("9e7c0d");

    const diffs = screen.getAllByTestId("strategy-commit-diff");
    expect(diffs[0]).toHaveTextContent("+3 commits · -0");
    expect(diffs[1]).toHaveTextContent("+2 KRs · -1 KR");

    expect(
      screen.getByText("Captured 3 new strategy commits from #leadership room"),
    ).toBeInTheDocument();
    expect(screen.getByText("Mira K.")).toBeInTheDocument();
  });

  it("renders the PaceAuthorTag when author.isPace is true", () => {
    renderWithProviders(<StrategyCommitLogCard commits={FIXTURE} />);
    expect(screen.getByTestId("pace-author-tag")).toBeInTheDocument();
  });

  it("hides the author name when the Pace tag shows, the tag already says Pace (ruling 2026-09-05)", () => {
    renderWithProviders(<StrategyCommitLogCard commits={FIXTURE} />);
    const paceTexts = screen.getAllByText("Pace");
    expect(paceTexts).toHaveLength(1);
    expect(paceTexts[0].closest('[data-testid="pace-author-tag"]')).not.toBeNull();
    expect(screen.getByText("Mira K.")).toBeInTheDocument();
  });

  it("does NOT render the PaceAuthorTag when no commit author has isPace=true", () => {
    const human: StrategyCommit[] = [
      {
        id: "h1",
        sha: "deadbe",
        when: "now",
        author: { id: "u9", name: "Alice", isPace: false },
        title: "human commit",
        diff: "+1",
      },
    ];
    renderWithProviders(<StrategyCommitLogCard commits={human} />);
    expect(screen.queryByTestId("pace-author-tag")).toBeNull();
  });

  it("renders the empty state when commits is empty", () => {
    renderWithProviders(<StrategyCommitLogCard commits={[]} />);
    expect(screen.getByTestId("strategy-commit-log-empty")).toBeInTheDocument();
    expect(
      screen.getByText(
        /No strategy commits yet\. Approve a draft plan or capture a decision to start the log\./,
      ),
    ).toBeInTheDocument();
  });

  it("fires onSeeAll when Open Strategy Graph is clicked", () => {
    const onSeeAll = vi.fn();
    renderWithProviders(
      <StrategyCommitLogCard commits={FIXTURE} onSeeAll={onSeeAll} />,
    );
    fireEvent.click(screen.getByTestId("strategy-commit-log-see-all"));
    expect(onSeeAll).toHaveBeenCalledTimes(1);
  });

  it("hides Open Strategy Graph when commits is empty", () => {
    renderWithProviders(
      <StrategyCommitLogCard commits={[]} onSeeAll={vi.fn()} />,
    );
    expect(screen.queryByTestId("strategy-commit-log-see-all")).toBeNull();
  });

  it("wears the editorial kit: .card frame, rulehead h2 with the button in .actions, .row rows, accent sha stamp, no inline style", () => {
    const { container } = renderWithProviders(
      <StrategyCommitLogCard commits={FIXTURE} onSeeAll={() => undefined} />,
    );
    const root = screen.getByTestId("strategy-commit-log-card");
    expect(root.classList.contains("card")).toBe(true);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    const h2 = screen.getByRole("heading", { level: 2, name: "Strategy commits" });
    expect(h2.parentElement?.classList.contains("rulehead")).toBe(true);
    const seeAll = screen.getByTestId("strategy-commit-log-see-all");
    expect(seeAll).toHaveClass("btn", "btn-line", "btn-sm");
    expect(seeAll.parentElement?.classList.contains("actions")).toBe(true);
    for (const r of screen.getAllByTestId("strategy-commit-row")) {
      expect(r.classList.contains("row")).toBe(true);
    }
    const shas = screen.getAllByTestId("strategy-commit-sha");
    expect(shas[0]).toHaveClass("stamp", "stamp-accent");
    const diffs = screen.getAllByTestId("strategy-commit-diff");
    expect(diffs[0].className).toContain("text-(--steady)");
    expect(screen.getByTestId("pace-author-tag")).toHaveClass("stamp", "stamp-accent");
  });

  it("adds no .card class when frame is none (Momentum owns the frame)", () => {
    renderWithProviders(<StrategyCommitLogCard commits={FIXTURE} frame="none" />);
    expect(screen.getByTestId("strategy-commit-log-card").classList.contains("card")).toBe(false);
  });
});
