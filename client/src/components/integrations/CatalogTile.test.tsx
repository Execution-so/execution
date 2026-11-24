import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CatalogTile } from "./CatalogTile";
import { STATUS_TIER_COPY } from "@shared/integration-catalog";

const base = {
  catalogKey: "hubspot",
  displayName: "HubSpot",
  category: "crm" as const,
  status: "supported_now" as const,
  logoUrl: null,
  capabilityBlurb: "Read where deals stand.",
  connected: false,
};

describe("CatalogTile", () => {
  it("renders name, blurb, and a Connect button when not connected + canConnect", () => {
    render(<CatalogTile entry={base} canConnect onConnect={() => {}} />);
    expect(screen.getByText("HubSpot")).toBeInTheDocument();
    expect(screen.getByText(/Read where deals stand/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /connect/i })).toBeInTheDocument();
  });

  it("loads its logo lazily, since Browse holds many tiles", () => {
    const { container } = render(
      <CatalogTile entry={{ ...base, logoUrl: "/api/integration-logos/hubspot" }} canConnect onConnect={() => {}} />,
    );
    expect(container.querySelector("img")).toHaveAttribute("loading", "lazy");
  });

  it("disables connect for non-privileged users", () => {
    render(<CatalogTile entry={base} canConnect={false} onConnect={() => {}} />);
    expect(screen.getByRole("button", { name: /connect/i })).toBeDisabled();
  });

  it("calls onConnect with the catalogKey", () => {
    const onConnect = vi.fn();
    render(<CatalogTile entry={base} canConnect onConnect={onConnect} />);
    fireEvent.click(screen.getByRole("button", { name: /connect/i }));
    expect(onConnect).toHaveBeenCalledWith("hubspot");
  });

  // ── Verified-tier rendering (design review D3-D13) ─────────────────────────

  it("(1) unconnected supported_now → 'Verified' badge + enabled Connect", () => {
    render(<CatalogTile entry={base} canConnect onConnect={() => {}} />);
    expect(screen.getByText("Verified")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /connect/i })).toBeEnabled();
  });

  it("(2) connected supported_now → verified connectedLine, NO 'rolling out'", () => {
    render(<CatalogTile entry={{ ...base, connected: true }} canConnect onConnect={() => {}} />);
    expect(screen.getByText(/Verified — hand-tested reads & writes/)).toBeInTheDocument();
    expect(screen.queryByText(/rolling out/i)).not.toBeInTheDocument();
    // Badge still present on connected tiles (badge-the-exception applies to both).
    expect(screen.getByText("Verified")).toBeInTheDocument();
  });

  // fails_when=a connected tile claims hand-tested writes in a workspace whose Pace writes to no tool
  it("(2, read only) connected supported_now → the line claims reads only", () => {
    render(<CatalogTile entry={{ ...base, connected: true }} canConnect readOnly onConnect={() => {}} />);
    expect(screen.getByText("Verified, hand-tested reads")).toBeInTheDocument();
    expect(screen.queryByText(/writes/)).toBeNull();
  });

  it("(3) unconnected surface_integration → NO 'Verified' text, enabled Connect", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "surface_integration" }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.queryByText("Verified")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /connect/i })).toBeEnabled();
  });

  it("(4) connected surface_integration → 'Core actions auto-mapped'", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "surface_integration", connected: true }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.getByText(/Core actions auto-mapped/)).toBeInTheDocument();
  });

  it("(5) coming_soon → 'Coming soon' pill, NO Connect button", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "coming_soon" }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.getByText(/Coming soon/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /connect/i })).not.toBeInTheDocument();
  });

  it("(6) IMPOSSIBLE connected×coming_soon → surface connectedLine, never 'Coming soon' beside connected", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "coming_soon", connected: true }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.getByText(/Core actions auto-mapped/)).toBeInTheDocument();
    expect(screen.queryByText(/Coming soon/)).not.toBeInTheDocument();
    expect(screen.getByText(/connected/i)).toBeInTheDocument();
  });

  it("(7) request_access unconnected → not connectable (no Connect button)", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "request_access" }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: /connect/i })).not.toBeInTheDocument();
  });

  it("(8) connected request_access → 'Pace support rolling out'", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "request_access", connected: true }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.getByText(/Pace support rolling out/)).toBeInTheDocument();
  });

  it("(9) role-gated viewer on connectable app → existing role title, distinct from status-gating", () => {
    render(<CatalogTile entry={base} canConnect={false} onConnect={() => {}} />);
    const btn = screen.getByRole("button", { name: /connect/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Ask an owner or admin to connect");
  });

  it("(10) badge title attribute equals tooltip copy", () => {
    render(<CatalogTile entry={base} canConnect onConnect={() => {}} />);
    const badge = screen.getByText("Verified");
    expect(badge).toHaveAttribute(
      "title",
      STATUS_TIER_COPY.supported_now.tooltip("HubSpot"),
    );
  });

  it("(11) Connect button has minHeight 44", () => {
    render(<CatalogTile entry={base} canConnect onConnect={() => {}} />);
    const btn = screen.getByRole("button", { name: /connect/i });
    expect(btn.style.minHeight).toBe("44px");
  });

  // ── PostHog project-picker affordance ─────────────────────────────────────

  it("(12) connected posthog with needsProjectSelection → amber 'Pick a project' affordance renders", () => {
    const posthogEntry = {
      ...base,
      catalogKey: "posthog",
      displayName: "PostHog",
      connected: true,
      needsProjectSelection: true,
    };
    const onManage = vi.fn();
    render(
      <CatalogTile entry={posthogEntry} canConnect onConnect={() => {}} onManage={onManage} />,
    );
    expect(screen.getByRole("button", { name: /pick a project/i })).toBeInTheDocument();
  });

  it("(13) connected posthog WITHOUT needsProjectSelection → no 'Pick a project' affordance", () => {
    const posthogEntry = {
      ...base,
      catalogKey: "posthog",
      displayName: "PostHog",
      connected: true,
      needsProjectSelection: false,
    };
    render(
      <CatalogTile entry={posthogEntry} canConnect onConnect={() => {}} onManage={() => {}} />,
    );
    expect(screen.queryByRole("button", { name: /pick a project/i })).not.toBeInTheDocument();
  });

  // ── Backlog 378: coming_soon vs request_access pill label ──────────────────

  it("(378) request_access unconnected -> 'Request access' pill, not 'Coming soon'", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "request_access" }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.getByText("Request access")).toBeInTheDocument();
    expect(screen.queryByText("Coming soon")).not.toBeInTheDocument();
  });

  it("(378) coming_soon unconnected -> still 'Coming soon' pill", () => {
    render(
      <CatalogTile
        entry={{ ...base, status: "coming_soon" }}
        canConnect
        onConnect={() => {}}
      />,
    );
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
    expect(screen.queryByText("Request access")).not.toBeInTheDocument();
  });

  // ── Backlog 688: logo onError fallback ──────────────────────────────────────

  it("(688) logo image that fails to load falls back to the initial-letter badge", () => {
    const { container } = render(
      <CatalogTile
        entry={{ ...base, logoUrl: "https://example.test/broken-logo.png" }}
        canConnect
        onConnect={() => {}}
      />,
    );
    // Decorative logo (alt="") has no accessible "img" role - query by tag.
    const img = container.querySelector("img")!;
    expect(img).toBeInTheDocument();
    fireEvent.error(img);
    expect(container.querySelector("img")).not.toBeInTheDocument();
    expect(screen.getByText("H")).toBeInTheDocument();
  });

  // ── Backlog 362: Connecting label ───────────────────────────────────────────

  it("(362) isConnecting -> button reads 'Connecting…' and is disabled", () => {
    render(<CatalogTile entry={base} canConnect isConnecting onConnect={() => {}} />);
    const btn = screen.getByRole("button", { name: /connecting/i });
    expect(btn).toBeDisabled();
  });

  it("(362) not connecting -> button reads plain 'Connect'", () => {
    render(<CatalogTile entry={base} canConnect isConnecting={false} onConnect={() => {}} />);
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
  });

  it("(14) clicking 'Pick a project' calls onManage with the entry", () => {
    const posthogEntry = {
      ...base,
      catalogKey: "posthog",
      displayName: "PostHog",
      connected: true,
      needsProjectSelection: true,
    };
    const onManage = vi.fn();
    render(
      <CatalogTile entry={posthogEntry} canConnect onConnect={() => {}} onManage={onManage} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /pick a project/i }));
    expect(onManage).toHaveBeenCalledWith(posthogEntry);
  });
});
