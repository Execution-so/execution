/**
 * "All teams" must survive a teams refresh. Before this change
 * setActiveTeamId(null) only removed the stored key, and refreshTeams treated
 * a missing key as "fall back to the default team", so the choice was undone
 * on the next reload or workspace switch. The stored sentinel "__all__" is
 * the contract under test.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { useAuth } from "./AuthContext";

const wsId = "ws-1";
const teams = [
  { id: "t-1", name: "Company", color: "#8b5cf6", isDefault: true },
  { id: "t-2", name: "Engineering", color: "#10b981", isDefault: false },
];

function Probe() {
  const { activeTeamId, workspaceTeams, setActiveTeamId } = useAuth();
  return (
    <div>
      <span data-testid="active">{String(activeTeamId)}</span>
      <span data-testid="count">{workspaceTeams.length}</span>
      <button type="button" onClick={() => setActiveTeamId(null)}>all</button>
    </div>
  );
}

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  localStorage.setItem("currentWorkspaceId", wsId);
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u-1", email: "u@x.com", fullName: "U" },
        workspaces: [{ id: wsId, name: "WS", role: "owner" }],
      } }),
    ),
    http.get(`/api/workspaces/${wsId}/teams`, () => HttpResponse.json({ success: true, data: { teams } })),
    http.get(`/api/workspaces/${wsId}/me/teams`, () => HttpResponse.json({ success: true, data: { teams } })),
  );
});

afterEach(() => {
  localStorage.clear();
});

function mount() {
  return renderWithProviders(<Probe />, { withAuth: true, queryClient: makeTestClient() });
}

describe("AuthProvider activeTeamId persistence", () => {
  it("falls back to the default team when nothing is stored (unchanged)", async () => {
    mount();

    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("2"));
    expect(screen.getByTestId("active")).toHaveTextContent("t-1");
  });

  it("keeps 'all teams' (null) across a teams refresh when the sentinel is stored", async () => {
    localStorage.setItem("activeTeamId", "__all__");
    mount();

    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("2"));
    expect(screen.getByTestId("active")).toHaveTextContent("null");
  });

  it("setActiveTeamId(null) stores the sentinel instead of removing the key", async () => {
    const user = userEvent.setup();
    mount();
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("2"));

    await user.click(screen.getByRole("button", { name: "all" }));

    expect(screen.getByTestId("active")).toHaveTextContent("null");
    expect(localStorage.getItem("activeTeamId")).toBe("__all__");
  });
});

// fails_when=the provider reads the workspace list or the user's own teams off the bare body instead of the { success, data } envelope.
describe("AuthProvider reads the workspace routes' envelope", () => {
  function Lists() {
    const { workspaces, myTeams, refreshWorkspaces } = useAuth();
    return (
      <div>
        <span data-testid="workspaces">{workspaces.length}</span>
        <span data-testid="my-teams">{myTeams.length}</span>
        <button type="button" onClick={() => refreshWorkspaces()}>refresh</button>
      </div>
    );
  }

  it("fills my teams and the refreshed workspace list from data", async () => {
    server.use(
      http.get("/api/workspaces", () =>
        HttpResponse.json({ success: true, data: { workspaces: [{ id: wsId }, { id: "ws-2" }] } }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<Lists />, { withAuth: true, queryClient: makeTestClient() });
    await waitFor(() => expect(screen.getByTestId("my-teams")).toHaveTextContent("2"));
    expect(screen.getByTestId("workspaces")).toHaveTextContent("1");

    await user.click(screen.getByRole("button", { name: "refresh" }));
    await waitFor(() => expect(screen.getByTestId("workspaces")).toHaveTextContent("2"));
  });
});
