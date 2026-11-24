import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { InitiativePaceSays } from "./InitiativePaceSays";

const openChat = vi.fn();
vi.mock("@/layouts/AppLayout", () => ({ usePace: () => ({ openChat }) }));

describe("InitiativePaceSays", () => {
  it("renders nothing when no insight exists", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/pulse-insights/by-entity", () =>
        HttpResponse.json({ data: null }),
      ),
    );
    const { container } = renderWithProviders(<InitiativePaceSays workspaceId="ws1" initiativeId="i1" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector("[data-testid='initiative-pace-says']")).toBeNull();
  });

  it("renders block + Ask Pace CTA when insight exists", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/pulse-insights/by-entity", () =>
        HttpResponse.json({
          data: { id: "i1", title: "No check-in for 11 days", body: "Want me to draft?", createdAt: new Date().toISOString() },
        }),
      ),
    );
    renderWithProviders(<InitiativePaceSays workspaceId="ws1" initiativeId="i1" />);
    expect(await screen.findByText("No check-in for 11 days")).toBeInTheDocument();
    expect(screen.getByText("Want me to draft?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ask pace/i })).toBeInTheDocument();
  });

  it("Ask Pace CTA opens chat with prefilled message", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/pulse-insights/by-entity", () =>
        HttpResponse.json({
          data: { id: "i1", title: "Drift detected", body: "x", createdAt: new Date().toISOString() },
        }),
      ),
    );
    renderWithProviders(<InitiativePaceSays workspaceId="ws1" initiativeId="i1" />);
    const btn = await screen.findByRole("button", { name: /ask pace/i });
    fireEvent.click(btn);
    expect(openChat).toHaveBeenCalledWith(expect.stringMatching(/Drift detected/));
  });
});
