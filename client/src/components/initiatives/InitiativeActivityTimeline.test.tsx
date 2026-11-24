import { describe, it, expect } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { InitiativeActivityTimeline } from "./InitiativeActivityTimeline";

describe("InitiativeActivityTimeline", () => {
  it("renders collapsed by default", () => {
    renderWithProviders(<InitiativeActivityTimeline workspaceId="ws1" initiativeId="i1" />);
    expect(screen.getByText(/show activity/i)).toBeInTheDocument();
    expect(screen.queryByTestId("activity-row")).not.toBeInTheDocument();
  });

  it("expands and loads events on click", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/strategy-graph/events/timeline/:entityId", () =>
        HttpResponse.json({
          data: [
            { id: "e1", eventType: "status_changed", actorName: "Dana", actorAvatarUrl: null, metadata: { from: "not_started", to: "in_progress" }, createdAt: new Date().toISOString() },
          ],
        }),
      ),
    );
    renderWithProviders(<InitiativeActivityTimeline workspaceId="ws1" initiativeId="i1" />);
    fireEvent.click(screen.getByText(/show activity/i));
    expect(await screen.findByText(/Dana/)).toBeInTheDocument();
    expect(screen.getByText(/changed status/i)).toBeInTheDocument();
  });
});
