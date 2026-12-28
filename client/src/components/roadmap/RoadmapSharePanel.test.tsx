import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { roadmapCopy } from "@/lib/copy/roadmap";
import type { SavedRoadmap } from "@shared/roadmaps";
import { RoadmapSharePanel } from "./RoadmapSharePanel";
import type { AutosaveStatus } from "./use-roadmap-autosave";

/** no_claim: the server is MSW; role and owner refusals live in server/routes/roadmaps.test.ts. */
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ currentWorkspace: { id: "ws-1" } }) }));

const copy = roadmapCopy.share;
const URL_ = "/api/workspaces/ws-1/roadmaps/r1/share";
const TOKEN = "tok_abc123";

const rm = (f: Partial<SavedRoadmap> = {}, groupBy = "key_result"): SavedRoadmap =>
  ({
    id: "r1",
    name: "Q1",
    viewType: "timeline",
    config: { groupBy, filters: {}, card: { owner: true, progress: true }, colorBy: "status", zoom: "month", showInactiveLanes: false },
    isBuiltIn: false,
    createdBy: null,
    createdAt: "2026-11-16T09:00:00.000Z",
    updatedAt: "2026-11-16T09:00:00.000Z",
    removed: { teamIds: [], ownerIds: [], planIds: [] },
    shared: false,
    ...f,
  }) as SavedRoadmap;

let shared: boolean;
let deletes: number;
function serve() {
  server.use(
    http.get(URL_+"/preview", () => HttpResponse.json({ data: {stamp:"reviewed",view:{ status:"ok",viewType:"timeline",rows:[],dependencies:[],name:"Q1" }} })),
    http.get(URL_, () => HttpResponse.json({ success: true, data: { shared, createdAt: shared ? "2026-11-20T09:00:00.000Z" : null } })),
    http.post(URL_, () => {
      shared = true;
      return HttpResponse.json({ success: true, data: { token: TOKEN } });
    }),
    http.delete(URL_, () => {
      deletes++;
      shared = false;
      return HttpResponse.json({ success: true });
    }),
  );
}

const panel = (roadmap: SavedRoadmap, o: { canEdit?: boolean; saveStatus?: AutosaveStatus; teamScoped?: boolean } = {}) => (
  <RoadmapSharePanel key={roadmap.id} roadmap={roadmap} canEdit={o.canEdit ?? true} saveStatus={o.saveStatus ?? "idle"} teamScoped={o.teamScoped ?? false} />
);

function setup(roadmap = rm(), o: { canEdit?: boolean; saveStatus?: AutosaveStatus; teamScoped?: boolean } = {}) {
  shared = roadmap.shared;
  serve();
  const view = renderWithProviders(panel(roadmap, o));
  return Object.assign(userEvent.setup(), { rerenderWith: (next: SavedRoadmap, no = o) => view.rerender(panel(next, no)) });
}
const openDialog = async (u: ReturnType<typeof userEvent.setup>, label: string = copy.open) => {
  await u.click(await screen.findByRole("button", { name: label }));
  await waitFor(() => expect(screen.queryByText("Checking the public view…")).toBeNull());
};

beforeEach(() => {
  deletes = 0;
});

describe("RoadmapSharePanel", () => {
  it("an editor turns it on and sees the link with a Copy button", async () => {
    const u = setup();
    await openDialog(u);
    await u.click(screen.getByRole("button", { name: copy.turnOn }));
    const field = (await screen.findByLabelText(copy.linkLabel)) as HTMLInputElement;
    expect(field.value.endsWith(`#${TOKEN}`)).toBe(true);
    expect(field.className).toContain("ph-no-capture");
    expect(screen.getByRole("button", { name: copy.copy })).toBeInTheDocument();
    expect(screen.getByText(copy.once)).toBeInTheDocument();
  });

  it("an owner-grouped roadmap shows the exact refusal copy and a disabled Turn on public link", async () => {
    const u = setup(rm({}, "owner"));
    await openDialog(u);
    expect(screen.getByText("Roadmaps grouped by owner show people's names, so they cannot be shared. Change Group rows by to share.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.turnOn })).toBeDisabled();
  });

  it("an owner-grouped shared roadmap can still be turned off", async () => {
    const u = setup(rm({ shared: true }, "owner"));
    await openDialog(u, copy.openOn);
    expect(await screen.findByRole("button", { name: copy.newLink })).toBeDisabled();
    expect(screen.getByRole("button", { name: copy.turnOff })).toBeEnabled();
  });

  it.each([
    ["saving", copy.saving],
    ["error", copy.saveFailed],
  ] as const)("turn on is disabled while the config is saving or failed to save (%s)", async (status, line) => {
    const u = setup(rm(), { saveStatus: status });
    await openDialog(u);
    expect(screen.getByRole("button", { name: copy.turnOn })).toBeDisabled();
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("a team picked in the switcher shows the all-teams line", async () => {
    const u = setup(rm(), { teamScoped: true });
    await openDialog(u);
    expect(screen.getByText(copy.teamScoped)).toBeInTheDocument();
  });

  it("a viewer sees the state and cannot change it", async () => {
    const u = setup(rm({ shared: true }), { canEdit: false });
    await openDialog(u, copy.openOn);
    expect(screen.getByText(copy.viewerOnly)).toBeInTheDocument();
    expect(screen.getByText(copy.onLine)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.turnOff })).toBeNull();
    expect(screen.queryByRole("button", { name: copy.turnOn })).toBeNull();
  });

  it("reopened later with the link on, it shows the shown-once line and Make a new link", async () => {
    const u = setup(rm({ shared: true }));
    await openDialog(u, copy.openOn);
    expect(screen.getByText(copy.laterOn)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.newLink })).toBeEnabled();
    expect(screen.queryByLabelText(copy.linkLabel)).toBeNull();
  });

  it("a failed turn on shows the try-again alert", async () => {
    const u = setup();
    server.use(http.post(URL_, () => HttpResponse.json({ success: false }, { status: 500 })));
    await openDialog(u);
    await u.click(screen.getByRole("button", { name: copy.turnOn }));
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.failed);
  });

  it("turn off asks a second step in the dialog (no browser dialog), Keep it leaves the link on, Turn off link shows the off state", async () => {
    const confirm = vi.spyOn(window, "confirm");
    const u = setup(rm({ shared: true }));
    await openDialog(u, copy.openOn);
    await u.click(await screen.findByRole("button", { name: copy.turnOff }));
    await waitFor(() => expect(screen.queryByText("Checking the public view…")).toBeNull());
    expect(screen.getByText(copy.confirmLine)).toBeInTheDocument();
    expect(deletes).toBe(0);
    await waitFor(() => expect(screen.getByRole("button", { name: copy.keep })).toHaveFocus());
    await u.click(screen.getByRole("button", { name: copy.keep }));
    expect(screen.getByText(copy.laterOn)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: copy.turnOff })).toHaveFocus());
    expect(deletes).toBe(0);
    await u.click(screen.getByRole("button", { name: copy.turnOff }));
    await u.click(screen.getByRole("button", { name: copy.confirmOff }));
    expect(await screen.findByRole("button", { name: copy.turnOn })).toBeInTheDocument();
    expect(deletes).toBe(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("Make a new link asks the same second step", async () => {
    const u = setup(rm({ shared: true }));
    await openDialog(u, copy.openOn);
    await u.click(await screen.findByRole("button", { name: copy.newLink }));
    await waitFor(() => expect(screen.queryByText("Checking the public view…")).toBeNull());
    expect(screen.getByText(copy.confirmLine)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: copy.newLink }));
    const field = (await screen.findByLabelText(copy.linkLabel)) as HTMLInputElement;
    expect(field.value.endsWith(`#${TOKEN}`)).toBe(true);
  });

  it("the Make a new link confirm button is disabled once a save starts", async () => {
    const u = setup(rm({ shared: true }));
    await openDialog(u, copy.openOn);
    await u.click(await screen.findByRole("button", { name: copy.newLink }));
    await waitFor(() => expect(screen.getByRole("button", { name: copy.newLink })).toBeEnabled());
    u.rerenderWith(rm({ shared: true }), { saveStatus: "saving" });
    expect(screen.getByRole("button", { name: copy.newLink })).toBeDisabled();
  });

  it("a link made for one roadmap is gone when the panel is keyed to another", async () => {
    const u = setup();
    await openDialog(u);
    await u.click(screen.getByRole("button", { name: copy.turnOn }));
    await screen.findByLabelText(copy.linkLabel);
    u.rerenderWith(rm({ id: "r2" }));
    expect(screen.queryByLabelText(copy.linkLabel)).toBeNull();
  });
});
