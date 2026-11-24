import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { User } from "lucide-react";
import { SettingsCard } from "./SettingsCard";

describe("SettingsCard", () => {
  it("renders title and children", () => {
    render(
      <SettingsCard icon={<User size={14} />} title="Profile">
        <div data-testid="kid">body</div>
      </SettingsCard>,
    );
    expect(screen.getByText("Profile")).toBeInTheDocument();
    expect(screen.getByTestId("kid")).toBeInTheDocument();
  });

  it("uses the flat-outline icon tile by default", () => {
    render(
      <SettingsCard icon={<User size={14} />} title="Workspace">
        body
      </SettingsCard>,
    );
    expect(screen.getByTestId("settings-card-icon-flat")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-card-icon-gradient")).toBeNull();
  });

  it("uses a gradient icon tile when iconStyle='gradient'", () => {
    render(
      <SettingsCard icon={<User size={14} />} title="Profile" iconStyle="gradient">
        body
      </SettingsCard>,
    );
    expect(screen.getByTestId("settings-card-icon-gradient")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-card-icon-flat")).toBeNull();
  });

  it("renders an optional description under the title", () => {
    render(
      <SettingsCard
        icon={<User size={14} />}
        title="Profile"
        description="Your name and contact info."
      >
        body
      </SettingsCard>,
    );
    expect(screen.getByText("Your name and contact info.")).toBeInTheDocument();
  });

  it("renders an optional action node next to the title", () => {
    render(
      <SettingsCard
        icon={<User size={14} />}
        title="Teams"
        action={<button data-testid="action-btn">Create</button>}
      >
        body
      </SettingsCard>,
    );
    expect(screen.getByTestId("action-btn")).toBeInTheDocument();
  });

  it("applies danger accent styling on accent='danger'", () => {
    const { rerender } = render(
      <SettingsCard
        icon={<User size={14} />}
        title="Delete account"
        data-testid="settings-card"
      >
        body
      </SettingsCard>,
    );
    const defaultBorderColor = screen.getByTestId("settings-card").style.borderColor;

    rerender(
      <SettingsCard
        icon={<User size={14} />}
        title="Delete account"
        accent="danger"
        data-testid="settings-card"
      >
        body
      </SettingsCard>,
    );
    const card = screen.getByTestId("settings-card");
    // The danger card gets a distinct (drift-tinted) border from the default card,
    // rather than pinning the literal colour value.
    expect(card.style.borderColor).not.toBe(defaultBorderColor);
  });
});
