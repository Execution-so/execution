import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";

const auth = vi.hoisted(() => ({ role: "editor" }));
vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({
    user: { id: "u1" },
    currentWorkspace: { id: "w1", features: {}, role: auth.role },
    workspaceTeams: [{ id: "t-company", name: "Company", isDefault: true }],
  }),
}));

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { AddKeyResultModal } from "./AddKeyResultModal";

beforeEach(() => {
  auth.role = "editor";
  toast.success.mockClear();
  toast.error.mockClear();
});

// The goal owner invite. fails_when=an invitation leaves before the Key Result it names exists,
// or the question is asked of someone the server would refuse.
describe("AddKeyResultModal, who owns this Key Result", () => {
  const LABEL = "Who owns this Key Result?";
  let created: unknown[];
  let invites: unknown[];
  let closed: number;

  function serve(inviteAnswer: () => Response = () => HttpResponse.json({ success: true, data: { invitation: { id: "inv-1" } } }, { status: 201 })) {
    server.use(
      http.post("*/api/workspaces/w1/plans/p1/objectives/o1/key-results", async ({ request }) => {
        created.push(await request.json());
        return HttpResponse.json({ success: true, data: { keyResult: { id: "kr-new" } } }, { status: 201 });
      }),
      http.post("*/api/workspaces/w1/members/invite", async ({ request }) => {
        invites.push(await request.json());
        return inviteAnswer();
      }),
    );
  }

  function show() {
    renderWithProviders(
      <AddKeyResultModal
        isOpen
        onClose={() => closed++}
        workspaceId="w1"
        planId="p1"
        objectiveId="o1"
        objectiveTitle="Grow"
        teamId="t-company"
      />,
    );
  }

  async function fillAndCreate(ownerEmail?: string) {
    // fails_when=a label is not tied to its input (found by label, not placeholder)
    await userEvent.type(screen.getByLabelText("Title"), "Weekly active teams");
    await userEvent.type(screen.getByLabelText("Target"), "120");
    expect(screen.getByLabelText("Baseline")).toHaveAttribute("type", "number");
    expect(screen.getByLabelText("Unit")).toHaveRole("combobox");
    if (ownerEmail) await userEvent.type(screen.getByLabelText(LABEL), ownerEmail);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
  }

  beforeEach(() => {
    created = [];
    invites = [];
    closed = 0;
    localStorage.setItem("accessToken", "token-1");
  });

  it.each(["owner", "admin"])("asks a workspace %s", (role) => {
    auth.role = role;
    show();
    expect(screen.getByLabelText(LABEL)).toHaveValue("");
  });

  it.each(["editor", "viewer"])("does not ask a workspace %s, who cannot invite", (role) => {
    auth.role = role;
    show();
    expect(screen.queryByLabelText(LABEL)).toBeNull();
  });

  it("left empty, creates the Key Result for the person adding it and invites no one", async () => {
    auth.role = "admin";
    serve();
    show();
    await fillAndCreate();
    await waitFor(() => expect(closed).toBe(1));
    expect(created).toEqual([{ title: "Weekly active teams", baseline: 0, target: 120, ownerId: "u1" }]);
    expect(invites).toEqual([]);
  });

  it("with an address, creates the Key Result first, then invites that person as the owner of it", async () => {
    auth.role = "admin";
    serve();
    show();
    await fillAndCreate("lead@example.com");
    await waitFor(() => expect(invites).toEqual([{ email: "lead@example.com", keyResultIds: ["kr-new"] }]));
    // Yours until they join.
    expect(created).toEqual([{ title: "Weekly active teams", baseline: 0, target: 120, ownerId: "u1" }]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Invitation sent to lead@example.com. They become the owner when they join."),
    );
    expect(closed).toBe(1);
  });

  it("an address that is no address stops the Key Result from being created", async () => {
    auth.role = "owner";
    serve();
    show();
    await fillAndCreate("lead-at-example");
    expect(toast.error).toHaveBeenCalledWith("Enter the owner's email address, or leave it empty.");
    expect(created).toEqual([]);
    expect(invites).toEqual([]);
    expect(closed).toBe(0);
  });

  it("says the Key Result was added when the invitation could not be sent", async () => {
    auth.role = "owner";
    serve(() => HttpResponse.json({ success: false, error: "boom" }, { status: 500 }));
    show();
    await fillAndCreate("lead@example.com");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The invitation to lead@example.com could not be sent. The Key Result was added and is yours for now.",
      ),
    );
    expect(created).toHaveLength(1);
  });

  it("says when the person is already in the workspace", async () => {
    auth.role = "owner";
    serve(() => HttpResponse.json({ success: false, error: "User is already a member" }, { status: 409 }));
    show();
    await fillAndCreate("lead@example.com");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^lead@example\.com is already in this workspace/)));
  });

  it("hands over the link when the server has no email set up", async () => {
    auth.role = "owner";
    serve(() => HttpResponse.json({ success: true, data: { invitation: { id: "inv-1", acceptUrl: "http://localhost/invitations/abc" } } }, { status: 201 }));
    show();
    await fillAndCreate("lead@example.com");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Invitation created for lead@example.com", expect.objectContaining({ duration: Infinity })),
    );
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringMatching(/^Invitation sent/));
  });
});
