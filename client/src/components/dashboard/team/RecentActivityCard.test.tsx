import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { RecentActivityCard } from "./RecentActivityCard";
import type { ActivityItem } from "@/hooks/use-team-dashboard";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

function item(overrides: Partial<ActivityItem>): ActivityItem {
  return {
    id: "e1",
    eventType: "initiative_created",
    entityType: null,
    entityId: null,
    payload: {},
    createdAt: new Date().toISOString(),
    userId: "u1",
    userFullName: "Devon R.",
    userAvatarUrl: null,
    ...overrides,
  };
}

describe("RecentActivityCard deep links", () => {
  it("renders a row with an initiative entity as a link to /initiatives/:id", () => {
    renderWithProviders(
      <RecentActivityCard items={[item({ entityType: "initiative", entityId: "i1" })]} />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/initiatives/i1");
  });

  it("renders a row with no entity as plain text, no link", () => {
    renderWithProviders(<RecentActivityCard items={[item({})]} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders a decision row using the plan id carried on the payload", () => {
    renderWithProviders(
      <RecentActivityCard
        items={[
          item({ entityType: "decision", entityId: "d1", payload: { planId: "p1" } }),
        ]}
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/plans/p1#plan-decisions");
  });

  it("renders a key result row with no plan id on the payload as plain text", () => {
    renderWithProviders(
      <RecentActivityCard items={[item({ entityType: "key_result", entityId: "kr1" })]} />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});
