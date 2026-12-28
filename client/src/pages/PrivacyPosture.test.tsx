import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import PrivacyPosture from "./PrivacyPosture";

// PublicNavbar pulls in posthog and possibly other heavy deps; stub.
vi.mock("@/components/PublicNavbar", () => ({
  PublicNavbar: () => <div data-testid="public-navbar-stub" />,
}));
vi.mock("@/components/Footer", () => ({
  Footer: () => <div data-testid="footer-stub" />,
}));

describe("PrivacyPosture (public page)", () => {
  it("renders the H1", () => {
    renderWithProviders(<PrivacyPosture />);
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
  });

  it("explains read-only issue access and the context sent for AI matching", () => {
    renderWithProviders(<PrivacyPosture />);
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent("read-only permissions");
    expect(main).toHaveTextContent("pull requests, issues and deployments");
    expect(main).toHaveTextContent("repository and branch names");
    expect(main).toHaveTextContent("Activity already recorded in your workspace remains there");
    // Self-hosted installations serve this guide without the marketing routes.
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "https://execution.so/privacy-policy");
  });

  it("includes the privacy posture title text", () => {
    renderWithProviders(<PrivacyPosture />);
    expect(screen.getByText(/GitHub privacy posture/i)).toBeInTheDocument();
  });
});
