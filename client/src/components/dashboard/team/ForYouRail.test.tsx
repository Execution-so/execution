import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { ForYouRail, type ForYouRailItem } from "./ForYouRail";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const onClick1 = vi.fn();
const onClick2 = vi.fn();

const FIXTURE: ForYouRailItem[] = [
  {
    id: "i1",
    icon: "alert-triangle",
    title: "Cost per AI product built and shipped",
    sub: "KR · 122d overdue",
    tone: "red",
    onClick: onClick1,
  },
  {
    id: "i2",
    icon: "sparkles",
    title: '"Decide on LLM" still past target',
    sub: "Pace · 4h ago",
    tone: "amber",
    onClick: onClick2,
  },
  {
    id: "i3",
    icon: "message-square",
    title: "Devon needs your sign-off on schema",
    sub: "Comment · 1d ago",
    tone: "violet",
    onClick: vi.fn(),
  },
];

describe("ForYouRail", () => {
  it("renders the section with accessible name", () => {
    renderWithProviders(<ForYouRail items={FIXTURE} />);
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
  });

  it("renders one row per item", () => {
    renderWithProviders(<ForYouRail items={FIXTURE} />);
    expect(screen.getAllByTestId("for-you-rail-row")).toHaveLength(3);
  });

  it("renders item titles and subs", () => {
    renderWithProviders(<ForYouRail items={FIXTURE} />);
    expect(
      screen.getByText("Cost per AI product built and shipped"),
    ).toBeInTheDocument();
    expect(screen.getByText("KR · 122d overdue")).toBeInTheDocument();
    expect(
      screen.getByText("Devon needs your sign-off on schema"),
    ).toBeInTheDocument();
  });

  it("renders count badge in header", () => {
    renderWithProviders(<ForYouRail items={FIXTURE} />);
    expect(screen.getByTestId("rail-header-count")).toHaveTextContent("3");
  });

  it("renders 'See all' CTA when onSeeAll is provided", () => {
    const onSeeAll = vi.fn();
    renderWithProviders(<ForYouRail items={FIXTURE} onSeeAll={onSeeAll} />);
    const cta = screen.getByTestId("rail-header-cta");
    expect(cta).toHaveTextContent("See all");
    fireEvent.click(cta);
    expect(onSeeAll).toHaveBeenCalledTimes(1);
  });

  it("does not render CTA when onSeeAll is omitted", () => {
    renderWithProviders(<ForYouRail items={FIXTURE} />);
    expect(screen.queryByTestId("rail-header-cta")).not.toBeInTheDocument();
  });

  it("fires onClick when a row is clicked", () => {
    onClick1.mockClear();
    onClick2.mockClear();
    renderWithProviders(<ForYouRail items={FIXTURE} />);
    const rows = screen.getAllByTestId("for-you-rail-row");
    fireEvent.click(rows[0]);
    expect(onClick1).toHaveBeenCalledTimes(1);
    fireEvent.click(rows[1]);
    expect(onClick2).toHaveBeenCalledTimes(1);
  });

  it("renders the empty state when items is empty", () => {
    renderWithProviders(<ForYouRail items={[]} />);
    expect(screen.getByTestId("for-you-rail-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/Nothing for you right now\./),
    ).toBeInTheDocument();
  });

  it("renders empty state with count badge 0", () => {
    renderWithProviders(<ForYouRail items={[]} />);
    expect(screen.getByTestId("rail-header-count")).toHaveTextContent("0");
  });
});
