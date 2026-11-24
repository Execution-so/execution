import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { fireEvent } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { UpcomingCard, type UpcomingItem } from "./UpcomingCard";

const FIXTURE: UpcomingItem[] = [
  {
    id: "u1",
    title: "Q2 KR check-in cadence",
    type: "check-in",
    when: "Tomorrow 10am",
    teamLabel: "Product",
  },
  {
    id: "u2",
    title: "AI infra cost decision",
    type: "meeting",
    when: "Wed 2pm",
  },
  {
    id: "u3",
    title: "Pricing engine, beta gate",
    type: "milestone",
    when: "Thu",
    teamLabel: "Eng",
    href: "/initiatives/u3",
  },
  {
    id: "u4",
    title: '"Decide on LLM" final deadline',
    type: "review",
    when: "Fri 5pm",
  },
];

describe("UpcomingCard", () => {
  it("renders the card heading", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Coming up this week" }),
    ).toBeInTheDocument();
  });

  it("renders one row per upcoming item", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} />);
    expect(screen.getAllByTestId("upcoming-row")).toHaveLength(4);
  });

  it("renders title, type chip, and when for each item", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} />);
    expect(screen.getByText("Q2 KR check-in cadence")).toBeInTheDocument();
    expect(screen.getByText("CHECK-IN")).toBeInTheDocument();
    expect(screen.getByText("Tomorrow 10am")).toBeInTheDocument();
  });

  it("exposes the type as a data attribute on each row", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} />);
    const rows = screen.getAllByTestId("upcoming-row");
    expect(rows[0].dataset.type).toBe("check-in");
    expect(rows[1].dataset.type).toBe("meeting");
    expect(rows[2].dataset.type).toBe("milestone");
    expect(rows[3].dataset.type).toBe("review");
  });

  it("renders teamLabel inline when provided", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} />);
    expect(screen.getByText("Product")).toBeInTheDocument();
    expect(screen.getByText("Eng")).toBeInTheDocument();
  });

  it("renders the count in the header (plural)", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} />);
    expect(screen.getByTestId("upcoming-count")).toHaveTextContent("4 ITEMS");
  });

  it("renders the count in the header (singular)", () => {
    renderWithProviders(<UpcomingCard items={[FIXTURE[0]]} />);
    expect(screen.getByTestId("upcoming-count")).toHaveTextContent("1 ITEM");
  });

  it("renders the empty state in Pace voice on the kit, no inline style", () => {
    const { container } = renderWithProviders(<UpcomingCard items={[]} />);
    const empty = screen.getByTestId("upcoming-empty");
    expect(empty).toHaveTextContent(/Milestones, check-ins and reviews due this week show up here/);
    expect(empty.classList.contains("caption")).toBe(true);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("hides the count when items is empty", () => {
    renderWithProviders(<UpcomingCard items={[]} />);
    expect(screen.queryByTestId("upcoming-count")).toBeNull();
  });

  it("wears the editorial kit: .card frame, rulehead h2 with the mono count caption, .row rows, type chips as toned stamps, caption meta, no inline style", () => {
    const { container } = renderWithProviders(<UpcomingCard items={FIXTURE} />);
    const root = screen.getByTestId("upcoming-card");
    expect(root.classList.contains("card")).toBe(true);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    const h2 = screen.getByRole("heading", { level: 2, name: "Coming up this week" });
    expect(h2.parentElement?.classList.contains("rulehead")).toBe(true);
    expect(screen.getByTestId("upcoming-count").classList.contains("caption")).toBe(true);
    for (const r of screen.getAllByTestId("upcoming-row")) {
      expect(r.classList.contains("row")).toBe(true);
    }
    const chips = screen.getAllByTestId("upcoming-type-chip");
    expect(chips[0]).toHaveClass("stamp", "stamp-accent"); // check-in
    expect(chips[1]).toHaveClass("stamp", "stamp-caution"); // meeting
    expect(chips[2]).toHaveClass("stamp", "stamp-steady"); // milestone
    expect(chips[3]).toHaveClass("stamp", "stamp-drift"); // review
    expect(screen.getByText("Tomorrow 10am").parentElement?.classList.contains("caption")).toBe(true);
  });

  it("adds no .card class when frame is none (Momentum owns the frame)", () => {
    renderWithProviders(<UpcomingCard items={FIXTURE} frame="none" />);
    expect(screen.getByTestId("upcoming-card").classList.contains("card")).toBe(false);
  });
});

describe("href navigation", () => {
  it("renders a row with href as an <a> carrying the href attribute and the row class", () => {
    const items = [{
      id: "i1", title: "Ship feature", type: "milestone" as const,
      when: "Tomorrow", href: "/initiatives/i1",
    }];
    const { container } = renderWithProviders(<UpcomingCard items={items} />);
    const link = container.querySelector("a[href='/initiatives/i1']");
    expect(link).not.toBeNull();
    expect(link?.classList.contains("row")).toBe(true);
    expect(link?.getAttribute("data-testid")).toBe("upcoming-row");
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });

  it("click navigates via wouter memory-location", () => {
    const { hook } = memoryLocation({ path: "/dashboard/momentum", record: true });
    const items = [{
      id: "kr1", title: "Check in on KR", type: "check-in" as const,
      when: "Today", href: "/plans/p1?kr=kr1",
    }];
    const { container } = renderWithProviders(
      <Router hook={hook}>
        <UpcomingCard items={items} />
      </Router>,
    );
    const link = container.querySelector("a[href='/plans/p1?kr=kr1']")!;
    fireEvent.click(link);
    expect(window.location.pathname).not.toBe("/dashboard/momentum");
  });

  it("row without href renders without an <a> wrapper (backward-compat)", () => {
    const items = [{
      id: "x", title: "No href row", type: "milestone" as const,
      when: "Today",
    }];
    const { container } = renderWithProviders(<UpcomingCard items={items} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("No href row");
  });
});
