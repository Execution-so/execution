/**
 * New roadmap template picker. no_claim: the server is MSW; the POST body shape
 * is pinned here, validation belongs to server/routes/roadmaps.test.ts.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation } from "wouter";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { RoadmapTemplatePicker } from "./RoadmapTemplatePicker";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1", role: "editor" } }),
}));

const API = "/api/workspaces/ws-1/roadmaps";
const Probe = () => <div data-testid="loc">{useLocation()[0]}</div>;

function setup() {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <>
      <RoadmapTemplatePicker open onOpenChange={onOpenChange} />
      <Probe />
    </>,
  );
  return { onOpenChange, user: userEvent.setup() };
}

const nameInput = () => screen.getByLabelText("Roadmap name") as HTMLInputElement;
const create = () => screen.getByRole("button", { name: "Create roadmap" });

describe("RoadmapTemplatePicker", () => {
  // protects=six templates as one radiogroup, first checked
  it("renders the six templates as a radiogroup with the first checked", () => {
    setup();
    expect(screen.getByText("START FROM A TEMPLATE")).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(6);
    ["Timeline by Key Result", "Timeline by team", "Timeline by owner", "Timeline by plan", "Kanban by status", "By start date"].forEach((n, i) =>
      expect(radios[i]).toHaveTextContent(n),
    );
    expect(screen.getByRole("radiogroup")).toBeInTheDocument();
    expect(radios[0]).toBeChecked();
    expect(radios[1]).not.toBeChecked();
  });

  // protects=D7/D16 arrow keys only select; fails_when=a request goes out or the preview stays
  it("moves the check and the preview with ArrowDown and sends no request", async () => {
    const posted = vi.fn();
    server.use(http.post(API, () => (posted(), HttpResponse.json({}))));
    const { user } = setup();
    screen.getAllByRole("radio")[0].focus();
    await user.keyboard("{ArrowDown}");
    const radios = screen.getAllByRole("radio");
    expect(radios[1]).toBeChecked();
    expect(radios[0]).not.toBeChecked();
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Timeline by team");
    expect(screen.getByText("Cross team planning and dependency talks.")).toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
  });

  // protects=name follows the template until edited
  it("prefills the name, follows the selection, and stops following after an edit", async () => {
    const { user } = setup();
    expect(nameInput()).toHaveValue("Timeline by Key Result");
    await user.click(screen.getAllByRole("radio")[2]);
    expect(nameInput()).toHaveValue("Timeline by owner");
    await user.clear(nameInput());
    await user.type(nameInput(), "Mine");
    await user.click(screen.getAllByRole("radio")[3]);
    expect(nameInput()).toHaveValue("Mine");
  });

  // protects=empty name cannot be created, spaces count as empty
  it("disables Create for an empty or space only name", async () => {
    const { user } = setup();
    await user.clear(nameInput());
    expect(create()).toBeDisabled();
    await user.type(nameInput(), "   ");
    expect(create()).toBeDisabled();
  });

  // protects=POST body, busy state, double click, navigation
  it("posts the trimmed name and groupBy once, shows aria-busy, then navigates", async () => {
    const bodies: unknown[] = [];
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    server.use(
      http.post(API, async ({ request }) => {
        bodies.push(await request.json());
        await pending;
        return HttpResponse.json({ success: true, data: { id: "r7" } }, { status: 201 });
      }),
    );
    const { user } = setup();
    await user.click(screen.getAllByRole("radio")[1]);
    await user.type(nameInput(), "  ");
    await user.click(create());
    expect(create()).toHaveAttribute("aria-busy", "true");
    await user.click(create());
    release();
    await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent("/roadmap/r7"));
    expect(bodies).toEqual([{ name: "Timeline by team", viewType: "timeline", config: { groupBy: "team" } }]);
  });

  // protects=failure keeps the dialog and the typed name
  it("shows an inline error and keeps the name when the POST fails", async () => {
    server.use(http.post(API, () => HttpResponse.json({ success: false }, { status: 500 })));
    const { user } = setup();
    await user.clear(nameInput());
    await user.type(nameInput(), "Keep me");
    await user.click(create());
    expect(await screen.findByRole("alert")).toHaveTextContent("That did not save. Try again.");
    expect(nameInput()).toHaveValue("Keep me");
    expect(screen.getByTestId("loc")).toHaveTextContent("/");
    await waitFor(() => expect(create()).not.toHaveAttribute("aria-busy", "true"));
  });

  // protects=Cancel is free
  it("Cancel closes and sends nothing", async () => {
    const posted = vi.fn();
    server.use(http.post(API, () => (posted(), HttpResponse.json({}))));
    const { user, onOpenChange } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(posted).not.toHaveBeenCalled();
  });

  // protects=closing mid-save cannot strand a roadmap; fails_when=Cancel or Esc closes while the POST is pending
  it("keeps the dialog open while the roadmap is being created", async () => {
    server.use(http.post(API, () => new Promise(() => {})));
    const { onOpenChange, user } = setup();
    await user.click(create());
    await waitFor(() => expect(create()).toHaveAttribute("aria-busy", "true"));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
  // protects=board templates post their view type; fails_when=a Kanban roadmap is created as a timeline
  it("creates a Kanban by status roadmap with its view type", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(API, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ success: true, data: { id: "r8" } }, { status: 201 });
      }),
    );
    const { user } = setup();
    await user.click(screen.getByRole("radio", { name: "Kanban by status" }));
    await user.click(create());
    await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent("/roadmap/r8"));
    expect(bodies).toEqual([{ name: "Kanban by status", viewType: "kanban", config: { groupBy: "none" } }]);
  });

  // protects=design review D9: the two board sketches differ and are not bars
  it("board templates preview columns of card blocks, Kanban 2 2 2 2 and Now, Next, Later 3 2 1", async () => {
    const { user } = setup();
    const blocks = () =>
      Array.from(screen.getByTestId("template-sketch").querySelectorAll("[data-sketch-column]")).map(
        (c) => c.querySelectorAll("[data-sketch-card]").length,
      );
    expect(screen.getByTestId("template-sketch")).toHaveAttribute("aria-hidden", "true");
    expect(blocks()).toEqual([]);
    await user.click(screen.getByRole("radio", { name: "Kanban by status" }));
    expect(blocks()).toEqual([2, 2, 2, 2]);
    await user.click(screen.getByRole("radio", { name: "By start date" }));
    expect(blocks()).toEqual([3, 2, 1]);
    expect(screen.getByText("Seeing what starts now, soon and later, by start date.")).toBeInTheDocument();
  });
});
