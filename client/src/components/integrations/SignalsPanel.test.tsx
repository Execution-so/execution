import type { ReactElement } from "react";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { SignalsPanel, latestPerSeries } from "./SignalsPanel";

function render(ui: ReactElement) {
  return renderWithProviders(ui, { queryClient: makeTestClient() });
}

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
});

afterEach(() => {
  localStorage.clear();
});

describe("latestPerSeries", () => {
  it("keeps only the newest row per source+signalKey series", () => {
    const rows = [
      { id: "a1", source: "notion", signalKey: "notion_pages_sampled", value: 10, unit: "pages", observedAt: "2026-05-01T00:00:00.000Z" },
      { id: "a2", source: "notion", signalKey: "notion_pages_sampled", value: 20, unit: "pages", observedAt: "2026-05-03T00:00:00.000Z" },
      { id: "a3", source: "notion", signalKey: "notion_pages_sampled", value: 15, unit: "pages", observedAt: "2026-05-02T00:00:00.000Z" },
      { id: "b1", source: "github", signalKey: "commits", value: 7, unit: null, observedAt: "2026-05-02T00:00:00.000Z" },
    ];

    const result = latestPerSeries(rows);

    expect(result).toHaveLength(2);
    const notion = result.find((r) => r.signalKey === "notion_pages_sampled");
    expect(notion?.id).toBe("a2");
    expect(notion?.value).toBe(20);
    const github = result.find((r) => r.signalKey === "commits");
    expect(github?.id).toBe("b1");
  });
});

describe("SignalsPanel", () => {
  it("renders ingested signals returned by the endpoint", async () => {
    server.use(
      http.get("/api/workspaces/ws1/signals", () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              id: "s1",
              source: "notion",
              signalKey: "notion_pages_sampled",
              value: 42,
              unit: "pages",
              observedAt: "2026-05-30T00:00:00.000Z",
            },
            {
              id: "s2",
              source: "github",
              signalKey: "commits",
              value: 7,
              unit: null,
              observedAt: "2026-05-29T00:00:00.000Z",
            },
          ],
        }),
      ),
    );

    render(<SignalsPanel workspaceId="ws1" />);

    expect(await screen.findByText(/what pace now sees/i)).toBeInTheDocument();
    // Humanized: raw snake_case keys are no longer shown verbatim.
    expect(screen.getByText("Pages sampled")).toBeInTheDocument();
    expect(screen.queryByText(/notion_pages_sampled/)).not.toBeInTheDocument();
    expect(screen.getByText("Commits")).toBeInTheDocument();
    expect(screen.getByText(/42/)).toBeInTheDocument();
  });

  it("renders nothing when the endpoint 404s (flag off)", async () => {
    server.use(
      http.get("/api/workspaces/ws1/signals", () =>
        HttpResponse.json({ success: false, error: "Signal fabric not enabled" }, { status: 404 }),
      ),
    );

    render(<SignalsPanel workspaceId="ws1" />);

    await waitFor(() =>
      expect(screen.queryByText(/what pace now sees/i)).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/no signals ingested yet/i)).not.toBeInTheDocument();
  });

  it("renders nothing when the server says the fabric is off (the default)", async () => {
    let asked = 0;
    server.use(
      http.get("/api/workspaces/ws1/signals", () => {
        asked++;
        return HttpResponse.json({ success: true, enabled: false, data: [] });
      }),
    );

    const { container } = render(<SignalsPanel workspaceId="ws1" />);

    await waitFor(() => expect(asked).toBe(1));
    // The loading line goes, and neither the heading nor "No signals ingested yet" replaces it.
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("filters tracked_* series out (TrackedMetricsPanel owns them — D1 replace-and-absorb)", async () => {
    server.use(
      http.get("/api/workspaces/ws1/signals", () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              id: "s1",
              source: "posthog",
              signalKey: "tracked_fea4175f-9e24-4f77",
              value: 27,
              unit: "users",
              observedAt: "2026-06-06T00:00:00.000Z",
            },
            {
              id: "s2",
              source: "notion",
              signalKey: "notion_pages_sampled",
              value: 25,
              unit: "pages",
              observedAt: "2026-06-06T00:00:00.000Z",
            },
          ],
        }),
      ),
    );

    render(<SignalsPanel workspaceId="ws1" />);

    expect(await screen.findByText("Pages sampled")).toBeInTheDocument();
    expect(screen.queryByText(/tracked_fea4175f/i)).not.toBeInTheDocument();
  });

  it("renders the empty-state copy when ALL signals are tracked_* (filtered list is empty)", async () => {
    server.use(
      http.get("/api/workspaces/ws1/signals", () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              id: "s1",
              source: "posthog",
              signalKey: "tracked_abc",
              value: 27,
              unit: "users",
              observedAt: "2026-06-06T00:00:00.000Z",
            },
          ],
        }),
      ),
    );

    render(<SignalsPanel workspaceId="ws1" />);

    expect(await screen.findByText(/no signals ingested yet/i)).toBeInTheDocument();
  });
});
