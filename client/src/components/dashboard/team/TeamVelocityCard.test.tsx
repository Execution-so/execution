import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { TeamVelocityCard } from "./TeamVelocityCard";

describe("TeamVelocityCard", () => {
  it("renders the card title", () => {
    renderWithProviders(
      <TeamVelocityCard
        series={[18, 22, 28, 32, 36, 48]}
        current={48}
        delta={33}
      />,
    );
    expect(screen.getByText("Team velocity")).toBeInTheDocument();
  });

  it("renders the current value", () => {
    renderWithProviders(
      <TeamVelocityCard series={[18, 22, 30]} current={30} delta={12} />,
    );
    expect(screen.getByTestId("team-velocity-current")).toHaveTextContent("30");
  });

  it("renders an up-arrow tag with + prefix for positive delta", () => {
    renderWithProviders(
      <TeamVelocityCard series={[18, 22, 30]} current={30} delta={33} />,
    );
    const tag = screen.getByTestId("team-velocity-delta");
    expect(tag).toHaveTextContent(/\+33%/);
    expect(tag.dataset.direction).toBe("up");
  });

  it("renders a down tag for negative delta", () => {
    renderWithProviders(
      <TeamVelocityCard series={[40, 30, 20]} current={20} delta={-25} />,
    );
    const tag = screen.getByTestId("team-velocity-delta");
    expect(tag).toHaveTextContent(/-25%/);
    expect(tag.dataset.direction).toBe("down");
  });

  it("renders the sparkline path when series has data", () => {
    renderWithProviders(
      <TeamVelocityCard series={[10, 20, 30, 40]} current={40} delta={20} />,
    );
    expect(screen.getByTestId("team-velocity-sparkline")).toBeInTheDocument();
  });

  it("renders the empty state when series is empty", () => {
    renderWithProviders(
      <TeamVelocityCard series={[]} current={0} delta={0} />,
    );
    expect(screen.getByTestId("team-velocity-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/Velocity will populate as initiatives ship\./),
    ).toBeInTheDocument();
  });

  it("hides the delta tag when series is empty", () => {
    renderWithProviders(
      <TeamVelocityCard series={[]} current={0} delta={0} />,
    );
    expect(screen.queryByTestId("team-velocity-delta")).toBeNull();
  });
});
