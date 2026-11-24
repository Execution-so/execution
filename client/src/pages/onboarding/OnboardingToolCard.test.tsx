import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { OnboardingToolCard } from "./OnboardingToolCard";
import type { CatalogEntryWire } from "@shared/integration-catalog";

// The card reads the workspace's plan (useCatalogApps); this one has every feature.
vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({ currentWorkspace: { id: "ws-1", features: {} } }),
}));

// A native card: it renders Connect without the Composio flag. Linear moved to Composio on 2026-09-16.
const linear: CatalogEntryWire = {
  catalogKey: "jira",
  displayName: "Jira",
  category: "engineering",
  status: "supported_now",
  logoUrl: null,
  capabilityBlurb: "Track work",
  connected: false,
} as CatalogEntryWire;

describe("OnboardingToolCard state machine", () => {
  it("renders connecting, connected and failed states", () => {
    const { rerender } = render(
      <OnboardingToolCard tool={linear} state="connecting" onConnect={vi.fn()} onRetry={vi.fn()} />,
    );
    expect(screen.getByText("CONNECTING...")).toHaveAttribute("aria-busy", "true");

    rerender(<OnboardingToolCard tool={linear} state="connected" onConnect={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.getByText("CONNECTED")).toBeInTheDocument();

    rerender(<OnboardingToolCard tool={linear} state="failed" onConnect={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/could not connect/i);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("renders the idle + Connect button and fires onConnect", () => {
    const onConnect = vi.fn();
    render(<OnboardingToolCard tool={linear} state="idle" onConnect={onConnect} onRetry={vi.fn()} />);
    screen.getByRole("button", { name: /connect/i }).click();
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("retry button fires onRetry", () => {
    const onRetry = vi.fn();
    render(<OnboardingToolCard tool={linear} state="failed" onConnect={vi.fn()} onRetry={onRetry} />);
    screen.getByRole("button", { name: "Try again" }).click();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
