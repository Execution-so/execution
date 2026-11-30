import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { tasksCopy } from "@/lib/copy/tasks";
import { TeamTaskSettings } from "./TeamTaskSettings";
import { TeamsPanel } from "./TeamsPanel";

const ws = "ws-test-1";
const copy = tasksCopy.teamSettings;
const team = {
  id: "t-2", workspaceId: ws, parentTeamId: null, name: "Engineering", description: null, color: "#10b981",
  isDefault: false, orderIndex: 0, taskKey: "ENG", cycleWeeks: null, cycleStartDay: 1,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
};

let patched: any[] = [];
let patchStatus = 200;
function role(r: string) {
  server.use(
    http.get(`/api/workspaces/${ws}/me/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: [{ id: "t-2", name: "Engineering", color: null, isDefault: false, role: r, isPrimaryTeam: true }] } }),
    ),
    http.get(`/api/workspaces/${ws}/teams`, () => HttpResponse.json({ success: true, data: { teams: [team] } })),
    http.patch(`/api/workspaces/${ws}/teams/t-2`, async ({ request }) => {
      patched.push(await request.json());
      return HttpResponse.json({ success: patchStatus === 200, data: { team } }, { status: patchStatus });
    }),
  );
}
const ui = (admin = false, t = team) =>
  renderWithProviders(<TeamTaskSettings workspaceId={ws} team={t} isAdmin={admin} />, { queryClient: makeTestClient() });

beforeEach(() => { patched = []; patchStatus = 200; });
afterEach(() => localStorage.clear());

describe("TeamTaskSettings", () => {
  it("rejects a key with a digit and disables Save", async () => {
    role("lead");
    ui();
    const u = userEvent.setup();
    const input = await screen.findByLabelText(copy.keyLabel);
    await u.clear(input);
    await u.type(input, "eng1");
    expect(screen.getByText(copy.keyInvalid)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.save })).toBeDisabled();
  });

  it("hides length and start day while cycles are off", async () => {
    role("lead");
    ui();
    await screen.findByLabelText(copy.keyLabel);
    expect(screen.queryByLabelText(copy.length)).toBeNull();
    expect(screen.queryByLabelText(copy.startDay)).toBeNull();
  });

  it("saves cycles with PATCH { cycleWeeks, cycleStartDay }", async () => {
    role("lead");
    ui();
    const u = userEvent.setup();
    const save = await screen.findByRole("button", { name: copy.save });
    expect(save).toBeDisabled();
    await u.click(screen.getByRole("switch", { name: copy.cyclesOn }));
    await u.click(screen.getByRole("button", { name: copy.save }));
    await waitFor(() => expect(patched).toEqual([{ cycleWeeks: 2, cycleStartDay: 1 }]));
  });

  it("warns before a key change and shows the duplicate message on a 409", async () => {
    role("lead");
    patchStatus = 409;
    ui();
    const u = userEvent.setup();
    const input = await screen.findByLabelText(copy.keyLabel);
    await u.clear(input);
    await u.type(input, "plat");
    expect(screen.getByText(copy.keyChange("ENG", "PLAT"))).toHaveClass("alert-drift");
    expect(patched).toEqual([]);
    await u.click(screen.getByRole("button", { name: copy.save }));
    expect(await screen.findByText(copy.keyTaken("PLAT"))).toBeInTheDocument();
    expect(patched).toEqual([{ taskKey: "PLAT" }]);
  });

  it("shows a non-lead the values as text with no inputs", async () => {
    role("editor");
    ui();
    await screen.findByText(copy.leadOnly);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: copy.save })).toBeNull();
  });

  it("opens that team's settings from ?team= in TeamsPanel", async () => {
    role("lead");
    localStorage.setItem("accessToken", "test-token");
    server.use(
      http.get("/api/auth/me", () =>
        HttpResponse.json({ success: true, data: { user: { id: "u1", email: "a@x.com", fullName: "A" }, workspaces: [] } }),
      ),
    );
    renderWithProviders(<TeamsPanel workspaceId={ws} isAdmin={false} />, { withAuth: true, initialPath: "/settings?section=teams&team=t-2", queryClient: makeTestClient() });
    expect(await screen.findByLabelText(copy.keyLabel)).toBeInTheDocument();
  });
});
