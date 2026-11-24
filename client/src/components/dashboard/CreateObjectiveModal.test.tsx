import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "@/test/test-utils";
import { server } from "@/test/msw-server";

vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({
    user: { id: "u1" },
    currentWorkspace: { id: "w1", features: {} },
    workspaceTeams: [{ id: "t-company", name: "Company", isDefault: true }],
  }),
}));

import { CreateObjectiveModal } from "./CreateObjectiveModal";

// fails_when=the modal reads the objective off the bare body instead of the { success, data } envelope.
describe("CreateObjectiveModal, submit", () => {
  it("creates the Key Result under the objective the server answered", async () => {
    const krPosts: string[] = [];
    server.use(
      http.post("*/api/workspaces/w1/plans/p1/objectives", () =>
        HttpResponse.json({ success: true, data: { objective: { id: "o-new" } } }, { status: 201 }),
      ),
      http.post("*/api/workspaces/w1/plans/p1/objectives/:objectiveId/key-results", ({ params }) => {
        krPosts.push(String(params.objectiveId));
        return HttpResponse.json({ success: true, data: { keyResult: { id: "kr-new" } } }, { status: 201 });
      }),
    );
    const onClose = vi.fn();
    renderWithProviders(
      <CreateObjectiveModal isOpen onClose={onClose} workspaceId="w1" planId="p1" planName="Company Q4" teamId="t-company" />,
    );
    fireEvent.change(screen.getByPlaceholderText(/Increase customer retention/), { target: { value: "Grow" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Key Result" }));
    fireEvent.change(screen.getByPlaceholderText(/Reduce monthly churn/), { target: { value: "Signups" } });
    fireEvent.change(screen.getByPlaceholderText("100"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(krPosts).toEqual(["o-new"]);
  });
});
