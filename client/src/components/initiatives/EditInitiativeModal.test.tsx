import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { EditInitiativeModal } from "./EditInitiativeModal";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

const baseProps = {
  open: true,
  onOpenChange: () => {},
  workspaceId: "ws1",
  initiativeId: "i1",
  initialTitle: "Improve trial→paid conversion",
  initialDescription: "Lock in the new pricing curve before the Q2 board review.",
  initialEndDate: "2026-06-30",
  initialKrId: "kr-current",
};

const KEY_RESULTS = [
  {
    id: "kr-current",
    title: "Trial→paid 8%",
    objectiveId: "o1",
    objectiveTitle: "Lift activation",
    planName: "Q2 Plan",
  },
  {
    id: "kr-other",
    title: "ARR $5M",
    objectiveId: "o2",
    objectiveTitle: "Hit ARR target",
    planName: "Q2 Plan",
  },
];

// No-dep responses — overridden per-test when needed.
const NO_DEPS: never[] = [];
const ALL_INITIATIVES = [
  { id: "i1", title: "Improve trial→paid conversion", primaryKrTitle: "Trial→paid 8%" },
  { id: "other-init", title: "Other initiative", primaryKrTitle: null },
  { id: "blocker-init", title: "Auth revamp", primaryKrTitle: "Login latency <200ms" },
];

beforeEach(() => {
  server.use(
    http.get("/api/workspaces/:wsId/initiatives/key-results", () =>
      HttpResponse.json({ success: true, data: { keyResults: KEY_RESULTS } }),
    ),
    http.get("/api/workspaces/:wsId/initiative-dependencies", () =>
      HttpResponse.json({ success: true, data: NO_DEPS }),
    ),
    http.get("/api/workspaces/:wsId/initiatives", () =>
      HttpResponse.json({ success: true, data: { initiatives: ALL_INITIATIVES } }),
    ),
  );
});

describe("EditInitiativeModal", () => {
  it("hydrates form with title, description, due date, and KR", async () => {
    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    expect(
      await screen.findByDisplayValue("Improve trial→paid conversion"),
    ).toBeInTheDocument();
    expect(
      screen.getByDisplayValue(/Lock in the new pricing curve/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/due date/i)).toHaveValue("2026-06-30");
  });

  it("Save button is disabled until form is dirty", async () => {
    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    const save = await screen.findByRole("button", { name: /save changes/i });
    expect(save).toBeDisabled();
  });

  it("Save button enables once user edits the title", async () => {
    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    const titleInput = await screen.findByDisplayValue(
      "Improve trial→paid conversion",
    );
    fireEvent.change(titleInput, {
      target: { value: "Improve trial→paid conversion (Q2)" },
    });
    expect(screen.getByRole("button", { name: /save changes/i })).toBeEnabled();
  });

  it("Save button enables when due date is changed", async () => {
    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    const due = await screen.findByLabelText(/due date/i);
    fireEvent.change(due, { target: { value: "2026-09-30" } });
    expect(screen.getByRole("button", { name: /save changes/i })).toBeEnabled();
  });

  it("Save button stays disabled when title is too short (< 2 chars)", async () => {
    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    const titleInput = await screen.findByDisplayValue(
      "Improve trial→paid conversion",
    );
    fireEvent.change(titleInput, { target: { value: "x" } });
    expect(
      screen.getByRole("button", { name: /save changes/i }),
    ).toBeDisabled();
  });

  it("PATCH only includes the changed fields on submit", async () => {
    let captured: Record<string, unknown> | null = null;
    server.use(
      http.patch(
        "/api/workspaces/:wsId/initiatives/:id",
        async ({ request }) => {
          captured = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ success: true, data: { initiative: { id: "i1", ...captured } } });
        },
      ),
    );

    let openState = true;
    renderWithProviders(
      <EditInitiativeModal
        {...baseProps}
        onOpenChange={(next) => {
          openState = next;
        }}
      />,
      { queryClient: makeQueryClient() },
    );

    const titleInput = await screen.findByDisplayValue(
      "Improve trial→paid conversion",
    );
    fireEvent.change(titleInput, { target: { value: "Trial→paid Q2 push" } });

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(captured).not.toBeNull();
      expect(captured!.title).toBe("Trial→paid Q2 push");
      // Description, endDate, KR weren't touched → not in payload.
      expect(captured!.description).toBeUndefined();
      expect(captured!.endDate).toBeUndefined();
    });
    await waitFor(() => expect(openState).toBe(false));
  });

  it("PATCH sends new endDate when due date is changed", async () => {
    let captured: Record<string, unknown> | null = null;
    server.use(
      http.patch(
        "/api/workspaces/:wsId/initiatives/:id",
        async ({ request }) => {
          captured = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ success: true, data: { initiative: { id: "i1", ...captured } } });
        },
      ),
    );

    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    const due = await screen.findByLabelText(/due date/i);
    fireEvent.change(due, { target: { value: "2026-09-30" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(captured).not.toBeNull();
      expect(captured!.endDate).toBe("2026-09-30");
    });
  });

  it("Changing the linked KR sends one PATCH with keyResultId and no link-kr request", async () => {
    let patched: Record<string, unknown> | null = null;
    let patchCount = 0;
    let linkRequests = 0;
    server.use(
      http.patch("/api/workspaces/:wsId/initiatives/:id", async ({ request }) => {
        patchCount += 1;
        patched = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ success: true, data: { initiative: {} } });
      }),
      http.delete("/api/workspaces/:wsId/initiatives/:id/link-kr/:krId", () => {
        linkRequests += 1;
        return HttpResponse.json({ success: true });
      }),
      http.post("/api/workspaces/:wsId/initiatives/:id/link-kr/:krId", () => {
        linkRequests += 1;
        return HttpResponse.json({ success: true });
      }),
    );

    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    // Wait for the KR list to load + open the Select via keyboard so cmdk
    // semantics aren't a factor here (this is a Radix Select).
    await screen.findByDisplayValue("Improve trial→paid conversion");
    const trigger = screen.getByLabelText(/linked key result/i);
    fireEvent.keyDown(trigger, { key: "Enter" });
    const otherOption = await screen.findByRole("option", { name: /ARR \$5M/i });
    fireEvent.click(otherOption);

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(patchCount).toBe(1);
      expect(patched).toEqual({ keyResultId: "kr-other" });
    });
    expect(linkRequests).toBe(0);
  });

  it("handles null initialDescription gracefully (no crash)", async () => {
    renderWithProviders(
      <EditInitiativeModal {...baseProps} initialDescription={null} />,
      { queryClient: makeQueryClient() },
    );
    expect(
      await screen.findByDisplayValue("Improve trial→paid conversion"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/description/i)).toHaveValue("");
  });

  it("handles null initialEndDate + null initialKrId gracefully", async () => {
    renderWithProviders(
      <EditInitiativeModal
        {...baseProps}
        initialEndDate={null}
        initialKrId={null}
      />,
      { queryClient: makeQueryClient() },
    );
    expect(
      await screen.findByDisplayValue("Improve trial→paid conversion"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/due date/i)).toHaveValue("");
  });

  // ---------------------------------------------------------------------------
  // Dependencies section
  // ---------------------------------------------------------------------------

  it("Dependencies section: shows empty state when no deps exist", async () => {
    // Default handler returns NO_DEPS — no override needed.
    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    // Wait for modal content to hydrate.
    await screen.findByDisplayValue("Improve trial→paid conversion");

    expect(await screen.findByText(/no dependencies yet/i)).toBeInTheDocument();
  });

  it("Dependencies section: populates blocks and blocked-by lists from cached deps", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [
          // i1 is blocked by blocker-init
          { id: "d1", workspaceId: "ws1", fromInitiativeId: "blocker-init", toInitiativeId: "i1", createdAt: "2026-01-01T00:00:00.000Z" },
          // i1 blocks other-init
          { id: "d2", workspaceId: "ws1", fromInitiativeId: "i1", toInitiativeId: "other-init", createdAt: "2026-01-01T00:00:00.000Z" },
        ] }),
      ),
    );

    renderWithProviders(<EditInitiativeModal {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    await screen.findByDisplayValue("Improve trial→paid conversion");

    // The initiative names from each list should appear.
    expect(await screen.findByText("Auth revamp")).toBeInTheDocument();
    expect(await screen.findByText("Other initiative")).toBeInTheDocument();

    // Both section heading labels should be present.
    const blockedByHeadings = screen.getAllByText(/blocked by/i);
    expect(blockedByHeadings.length).toBeGreaterThanOrEqual(1);
    const blocksHeadings = screen.getAllByText(/blocks/i);
    expect(blocksHeadings.length).toBeGreaterThanOrEqual(1);
  });

  it("Dependencies section: 'Link as dependency…' button opens the picker dialog", async () => {
    renderWithProviders(<EditInitiativeModal {...baseProps} canEdit />, {
      queryClient: makeQueryClient(),
    });

    await screen.findByDisplayValue("Improve trial→paid conversion");
    // Also need initiative deps endpoint to settle so the button renders.
    expect(await screen.findByText(/link as dependency/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/link as dependency/i));

    // InitiativePickerDialog should appear.
    expect(await screen.findByRole("dialog", { name: /link a dependency/i })).toBeInTheDocument();
  });

  it("Dependencies section: canEdit=false hides × buttons and Link button", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [
          { id: "d1", workspaceId: "ws1", fromInitiativeId: "blocker-init", toInitiativeId: "i1", createdAt: "2026-01-01T00:00:00.000Z" },
        ] }),
      ),
    );

    renderWithProviders(
      <EditInitiativeModal {...baseProps} canEdit={false} />,
      { queryClient: makeQueryClient() },
    );

    await screen.findByDisplayValue("Improve trial→paid conversion");
    // Wait for deps to show.
    expect(await screen.findByText("Auth revamp")).toBeInTheDocument();

    // × buttons should not be present.
    const removeButtons = screen.queryAllByLabelText(/remove dependency/i);
    expect(removeButtons.length).toBe(0);

    // Link button should not be present.
    expect(screen.queryByText(/link as dependency/i)).not.toBeInTheDocument();
  });
});
