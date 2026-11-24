import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import {
  YourInitiativesCard,
  type YourInitiative,
} from "./YourInitiativesCard";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const FIXTURE: YourInitiative[] = [
  {
    id: "i1",
    title: "Finish new corporate website",
    status: "blocked",
    progressPct: 62,
    krLabel: "Inbound leads",
    dueDate: "Apr 29 · 11d overdue",
  },
  {
    id: "i2",
    title: "Launch dynamic pricing engine",
    status: "in_progress",
    progressPct: 78,
    krLabel: "Avg deal size +12%",
    dueDate: "May 24",
  },
  {
    id: "i3",
    title: "Decide on LLM provider",
    status: "not_started",
    progressPct: 0,
    krLabel: "AI assistant beta",
  },
];

describe("YourInitiativesCard", () => {
  it("renders the card title", () => {
    renderWithProviders(
      <YourInitiativesCard
        initiatives={FIXTURE}
        onInitiativeClick={vi.fn()}
      />,
    );
    expect(screen.getByText("Your initiatives")).toBeInTheDocument();
  });

  it("renders one row per initiative", () => {
    renderWithProviders(
      <YourInitiativesCard
        initiatives={FIXTURE}
        onInitiativeClick={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("your-initiative-row")).toHaveLength(3);
  });

  it("renders the status badge with the correct label per status", () => {
    renderWithProviders(
      <YourInitiativesCard
        initiatives={FIXTURE}
        onInitiativeClick={vi.fn()}
      />,
    );
    const badges = screen.getAllByTestId("your-initiative-status-badge");
    expect(badges[0]).toHaveTextContent("BLOCKED");
    expect(badges[1]).toHaveTextContent("ACTIVE");
    expect(badges[2]).toHaveTextContent("PLANNED");
  });

  it("renders progress percentage text", () => {
    renderWithProviders(
      <YourInitiativesCard
        initiatives={FIXTURE}
        onInitiativeClick={vi.fn()}
      />,
    );
    expect(screen.getByText(/62% complete/)).toBeInTheDocument();
    expect(screen.getByText(/78% complete/)).toBeInTheDocument();
  });

  it("renders the KR label per row", () => {
    renderWithProviders(
      <YourInitiativesCard
        initiatives={FIXTURE}
        onInitiativeClick={vi.fn()}
      />,
    );
    expect(screen.getByText(/Inbound leads/)).toBeInTheDocument();
    expect(screen.getByText(/AI assistant beta/)).toBeInTheDocument();
  });

  it("fires onInitiativeClick with the row id when a row is clicked", () => {
    const onInitiativeClick = vi.fn();
    renderWithProviders(
      <YourInitiativesCard
        initiatives={FIXTURE}
        onInitiativeClick={onInitiativeClick}
      />,
    );
    const rows = screen.getAllByTestId("your-initiative-row");
    fireEvent.click(rows[1]);
    expect(onInitiativeClick).toHaveBeenCalledWith("i2");
  });

  it("renders the empty state when initiatives is empty", () => {
    renderWithProviders(
      <YourInitiativesCard initiatives={[]} onInitiativeClick={vi.fn()} />,
    );
    expect(screen.getByTestId("your-initiatives-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/You don't own any initiatives in this team yet\./),
    ).toBeInTheDocument();
  });

  // fails_when=wouter's Link renders its own anchor around the CTA's
  it("renders the empty CTA as one anchor", () => {
    renderWithProviders(
      <YourInitiativesCard
        initiatives={[]}
        onInitiativeClick={vi.fn()}
        emptyCta={{ label: "See initiatives", href: "/initiatives" }}
      />,
    );
    const cta = screen.getByTestId("your-initiatives-empty-cta");
    expect(cta).toHaveAttribute("href", "/initiatives");
    expect(cta.parentElement?.closest("a")).toBeNull();
  });

  it("hides the count tag when initiatives is empty", () => {
    renderWithProviders(
      <YourInitiativesCard initiatives={[]} onInitiativeClick={vi.fn()} />,
    );
    expect(screen.queryByText(/you.re the owner/)).toBeNull();
  });
});
