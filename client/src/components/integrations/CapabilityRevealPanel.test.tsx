import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { CapabilityRevealPanel } from "./CapabilityRevealPanel";

// ── Sonner toast spy ──────────────────────────────────────────────────────────

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

// ── Fixtures ──────────────────────────────────────────────────────────────────

const WS_ID = "ws-test";
const CATALOG_KEY = "asana";

// Surface app: keeps the exploring/learning flow.
const readyEntry = {
  catalogKey: "asana",
  displayName: "Asana",
  category: "productivity",
  status: "surface_integration",
  logoUrl: null,
  capabilityBlurb: null,
  connected: true,
  connectedIntegrationId: "int-1",
  capabilities: ["tasks", "projects"],
  suggestedPrompt:
    "Ask Pace what's happening across your Asana tasks and projects.",
  deriveState: "ready",
};

const learningEntry = {
  catalogKey: "asana",
  displayName: "Asana",
  category: "productivity",
  status: "surface_integration",
  logoUrl: null,
  capabilityBlurb: null,
  connected: true,
  connectedIntegrationId: "int-1",
  deriveState: "learning",
};

function makeListResponse(entry: object) {
  return HttpResponse.json({
    success: true,
    data: { entries: [entry], total: 1 },
  });
}

// ── Common render helper ──────────────────────────────────────────────────────

function renderPanel(overrides?: {
  onClose?: () => void;
  status?: "supported_now" | "surface_integration";
}) {
  const onClose = overrides?.onClose ?? vi.fn();
  return renderWithProviders(
    <CapabilityRevealPanel
      appName="Asana"
      catalogKey={CATALOG_KEY}
      workspaceId={WS_ID}
      status={overrides?.status ?? "surface_integration"}
      onClose={onClose}
    />,
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("CapabilityRevealPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. ready immediately: renders capability chips and Ask Pace nudge", async () => {
    server.use(
      http.get("*/integrations/catalog", () => makeListResponse(readyEntry)),
    );

    renderPanel();

    // Wait for query to resolve and chips to appear
    await screen.findByText("tasks");
    expect(screen.getByText("projects")).toBeInTheDocument();

    // Ask Pace nudge link
    const nudgeLink = screen.getByRole("link", { name: /ask pace/i });
    expect(nudgeLink).toBeInTheDocument();
    expect(nudgeLink.getAttribute("href")).toMatch(/\/pace\?prefill=/);
    expect(nudgeLink.getAttribute("href")).toContain(
      encodeURIComponent(
        "Ask Pace what's happening across your Asana tasks and projects.",
      ),
    );
  });

  it("2. learning → reveal: shows exploring message then chips after poll", async () => {
    let callCount = 0;
    server.use(
      http.get("*/integrations/catalog", () => {
        callCount += 1;
        // First call: learning; subsequent calls: ready
        const entry = callCount <= 1 ? learningEntry : readyEntry;
        return makeListResponse(entry);
      }),
    );

    renderPanel();

    // Should show "exploring" / "mapping" message initially
    await waitFor(() => {
      expect(
        screen.getByText(/exploring|mapping/i),
      ).toBeInTheDocument();
    });

    // Advance time to trigger a poll refetch (~3s)
    await vi.advanceTimersByTimeAsync(3000);

    // Now should show chips
    await waitFor(() => {
      expect(screen.getByText("tasks")).toBeInTheDocument();
    });
    expect(screen.getByText("projects")).toBeInTheDocument();
  });

  it("3. bounded poll → fallback: after 40s with no ready, shows quiet fallback copy", async () => {
    server.use(
      http.get("*/integrations/catalog", () => makeListResponse(learningEntry)),
    );

    renderPanel();

    // Initially should show "exploring"
    await waitFor(() => {
      expect(screen.getByText(/exploring|mapping/i)).toBeInTheDocument();
    });

    // Advance past the 40s cap
    await vi.advanceTimersByTimeAsync(40000);

    // Should show fallback copy
    await waitFor(() => {
      const el = document.body.textContent ?? "";
      expect(
        el.match(/still learning|integrations page/i) !== null,
      ).toBe(true);
    });

    // Chips should NOT appear
    expect(screen.queryByText("tasks")).not.toBeInTheDocument();
  });

  it("4. nudge target: Ask Pace link href contains /pace?prefill= with encoded prompt", async () => {
    server.use(
      http.get("*/integrations/catalog", () => makeListResponse(readyEntry)),
    );

    renderPanel();

    await screen.findByText("tasks");

    const link = screen.getByRole("link", { name: /ask pace/i });
    const href = link.getAttribute("href") ?? "";
    expect(href).toMatch(/^\/pace\?prefill=/);
    expect(href).toContain(
      encodeURIComponent(
        "Ask Pace what's happening across your Asana tasks and projects.",
      ),
    );
  });

  it("6. flag-OFF: renders nothing when entry lacks deriveState", async () => {
    server.use(
      http.get("*/integrations/catalog", () =>
        HttpResponse.json({
          success: true,
          data: {
            entries: [
              {
                catalogKey: "asana",
                displayName: "Asana",
                category: "productivity",
                status: "surface_integration",
                logoUrl: null,
                capabilityBlurb: null,
                connected: true,
              },
            ],
            total: 1,
          },
        }),
      ),
    );

    const { container } = renderPanel();

    // Let the query settle
    await vi.advanceTimersByTimeAsync(0);

    // Panel must render nothing — entry exists but lacks deriveState (flag OFF)
    expect(container).toBeEmptyDOMElement();
  });

  it("5. polling stops at ready — no further requests after deriveState flips", async () => {
    let requestCount = 0;
    server.use(
      http.get("*/integrations/catalog", () => {
        requestCount += 1;
        // 1st request: learning; 2nd+ requests: ready
        const entry = requestCount <= 1 ? learningEntry : readyEntry;
        return makeListResponse(entry);
      }),
    );

    renderPanel();

    // Wait for the initial learning state to appear
    await waitFor(() => {
      expect(screen.getByText(/exploring|mapping/i)).toBeInTheDocument();
    });

    // Advance 3 s → triggers the 2nd request which returns ready → chips render
    await vi.advanceTimersByTimeAsync(3000);

    await waitFor(() => {
      expect(screen.getByText("tasks")).toBeInTheDocument();
    });

    // Snapshot request count right after resolve
    const countAtResolve = requestCount;

    // Advance another 15 s (5 × POLL_INTERVAL_MS) — polling must NOT fire
    await vi.advanceTimersByTimeAsync(15000);

    expect(requestCount).toBe(countAtResolve);
  });

  // ── Verified-branch (design review D3-D13) ─────────────────────────────────

  it("(19) supported_now app → 'verified toolkit is ready' + no 'exploring' copy", async () => {
    // Even a learning deriveState must not gate the verified branch — it leads
    // with the verified copy and skips the exploring/learning flow entirely.
    server.use(
      http.get("*/integrations/catalog", () => makeListResponse(learningEntry)),
    );

    renderPanel({ status: "supported_now" });

    // "Asana" sits inside a <strong>, so the sentence spans text nodes —
    // assert against the panel's normalized textContent rather than a single node.
    await waitFor(() => {
      const text = (document.body.textContent ?? "").replace(/\s+/g, " ");
      expect(text).toContain("Asana connected. Pace's verified toolkit is ready.");
    });
    expect(screen.queryByText(/exploring|mapping/i)).not.toBeInTheDocument();
  });

  // ── Backlog 507: spinner motion ─────────────────────────────────────────────

  it("(507) learning spinner carries a real animation class, not a static ring", async () => {
    server.use(
      http.get("*/integrations/catalog", () => makeListResponse(learningEntry)),
    );

    renderPanel();

    await waitFor(() => {
      expect(screen.getByRole("status", { name: /loading/i })).toBeInTheDocument();
    });
    expect(screen.getByRole("status", { name: /loading/i }).className).toMatch(/animate-spin/);
  });

  it("(20) surface app → existing exploring/learning flow unchanged", async () => {
    server.use(
      http.get("*/integrations/catalog", () => makeListResponse(learningEntry)),
    );

    renderPanel({ status: "surface_integration" });

    await waitFor(() => {
      expect(screen.getByText(/exploring|mapping/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByText(/verified toolkit is ready/),
    ).not.toBeInTheDocument();
  });
});
