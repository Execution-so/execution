import { describe, it, expect, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "@/test/test-utils";
import { IntegrationCard } from "./IntegrationCard";

describe("IntegrationCard", () => {
  it("renders the name, sub-label, and why copy", () => {
    renderWithProviders(
      <IntegrationCard
        id="github"
        name="GitHub"
        sub="Repos & PRs"
        status="not_connected"
        why="Powers Execution Drift via PR cadence."
      />,
    );
    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("Repos & PRs")).toBeInTheDocument();
    expect(
      screen.getByText(/Powers Execution Drift via PR cadence/i),
    ).toBeInTheDocument();
  });

  it("renders the 'connected' visual state with a LIVE pill and Configure link", () => {
    const onConfigureClick = vi.fn();
    renderWithProviders(
      <IntegrationCard
        id="github"
        name="GitHub"
        sub="Repos & PRs"
        status="connected"
        why="Powers Execution Drift."
        onConfigureClick={onConfigureClick}
      />,
    );
    expect(screen.getByTestId("integration-card-github-live")).toBeInTheDocument();
    expect(screen.getByText("LIVE")).toBeInTheDocument();
    const configureBtn = screen.getByTestId("integration-card-github-configure");
    fireEvent.click(configureBtn);
    expect(onConfigureClick).toHaveBeenCalledTimes(1);
    // No Connect / Finish setup buttons in connected state
    expect(screen.queryByTestId("integration-card-github-connect")).toBeNull();
    expect(
      screen.queryByTestId("integration-card-github-finish-setup"),
    ).toBeNull();
  });

  it("renders the 'pending' visual state with a 'Finish setup' CTA", () => {
    const onConnectClick = vi.fn();
    renderWithProviders(
      <IntegrationCard
        id="slack"
        name="Slack"
        sub="my.slack.com"
        status="pending"
        why="Required for Focus Drift."
        onConnectClick={onConnectClick}
      />,
    );
    const finishBtn = screen.getByTestId("integration-card-slack-finish-setup");
    expect(finishBtn).toHaveTextContent(/Finish setup/i);
    fireEvent.click(finishBtn);
    expect(onConnectClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("LIVE")).toBeNull();
  });

  it("renders the 'not_connected' visual state with a 'Connect' CTA", () => {
    const onConnectClick = vi.fn();
    renderWithProviders(
      <IntegrationCard
        id="linear"
        name="Linear"
        sub="Issues & cycles"
        status="not_connected"
        why="Maps issues to Key Results."
        onConnectClick={onConnectClick}
      />,
    );
    const connectBtn = screen.getByTestId("integration-card-linear-connect");
    expect(connectBtn).toHaveTextContent(/Connect/i);
    fireEvent.click(connectBtn);
    expect(onConnectClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("LIVE")).toBeNull();
    expect(
      screen.queryByTestId("integration-card-linear-finish-setup"),
    ).toBeNull();
  });

  it("wears the editorial kit, not inline v2 styles", () => {
    // .toolcard (+ .on when connected, same as OnboardingToolCard), .stamp-*
    // for LIVE, .btn for the CTAs; no inline style anywhere.
    const { rerender } = renderWithProviders(
      <IntegrationCard id="github" name="GitHub" sub="Repos & PRs" status="connected" why="Powers Execution Drift." />,
    );
    const root = screen.getByTestId("integration-card-github");
    expect(root).toHaveClass("toolcard", "on");
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    expect(screen.getByTestId("integration-card-github-live")).toHaveClass("stamp", "stamp-steady");
    expect(screen.getByTestId("integration-card-github-configure")).toHaveClass("btn", "btn-line", "btn-sm");
    rerender(<IntegrationCard id="github" name="GitHub" sub="Repos & PRs" status="pending" why="Powers Execution Drift." />);
    expect(screen.getByTestId("integration-card-github")).not.toHaveClass("on");
    expect(screen.getByTestId("integration-card-github-finish-setup")).toHaveClass("btn", "btn-ink", "btn-sm");
    rerender(<IntegrationCard id="github" name="GitHub" sub="Repos & PRs" status="not_connected" why="Powers Execution Drift." />);
    expect(screen.getByTestId("integration-card-github-connect")).toHaveClass("btn", "btn-line", "btn-sm");
  });

  it("data-status attribute matches the prop", () => {
    const { rerender } = renderWithProviders(
      <IntegrationCard
        id="notion"
        name="Notion"
        sub="Strategy docs"
        status="not_connected"
        why="Pulls strategy notes."
      />,
    );
    expect(
      screen.getByTestId("integration-card-notion").getAttribute("data-status"),
    ).toBe("not_connected");
    rerender(
      <IntegrationCard
        id="notion"
        name="Notion"
        sub="Strategy docs"
        status="connected"
        why="Pulls strategy notes."
      />,
    );
    expect(
      screen.getByTestId("integration-card-notion").getAttribute("data-status"),
    ).toBe("connected");
  });
});
