import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { getQueryFn } from "@/lib/queryClient";
import { renderWithProviders } from "@/test/test-utils";
import { RoadmapBarContextMenu } from "./RoadmapBarContextMenu";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        queryFn: getQueryFn({ on401: "returnNull" }),
      },
      mutations: { retry: false },
    },
  });
}

const INIT_ID = "init-a";
const WS_ID = "ws1";

const baseProps = {
  initiativeId: INIT_ID,
  workspaceId: WS_ID,
  canEdit: true,
  onLinkDependency: vi.fn(),
  onAddDependency: vi.fn(),
  onEdit: vi.fn(),
  onOpenDetail: vi.fn(),
};

function noDeps() {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/initiative-dependencies`, () =>
      HttpResponse.json({ success: true, data: [] }),
    ),
  );
}

function withDeps() {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/initiative-dependencies`, () =>
      HttpResponse.json({ success: true, data: [
        {
          id: "dep-1",
          workspaceId: WS_ID,
          fromInitiativeId: INIT_ID,
          toInitiativeId: "init-b",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "dep-2",
          workspaceId: WS_ID,
          fromInitiativeId: "init-c",
          toInitiativeId: INIT_ID,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ] }),
    ),
  );
}

describe("RoadmapBarContextMenu", () => {
  it("opens the menu and shows all three items on right-click", async () => {
    noDeps();
    renderWithProviders(
      <RoadmapBarContextMenu {...baseProps}>
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );

    const trigger = screen.getByTestId("bar");
    fireEvent.contextMenu(trigger);

    expect(
      await screen.findByText(/link as dependency/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/edit…/i)).toBeInTheDocument();
    expect(screen.getByText(/open detail/i)).toBeInTheDocument();
  });

  it("keeps the menu open if the opening right click ends on a menu item", async () => {
    noDeps();
    const onLinkDependency = vi.fn();
    renderWithProviders(
      <RoadmapBarContextMenu {...baseProps} onLinkDependency={onLinkDependency}>
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );

    fireEvent.contextMenu(screen.getByTestId("bar"));
    const item = await screen.findByText(/link as dependency/i);
    fireEvent(item, new MouseEvent("pointerup", { button: 2, bubbles: true, cancelable: true }));
    expect(onLinkDependency).not.toHaveBeenCalled();
    expect(item).toBeVisible();
    fireEvent.click(item);
    expect(onLinkDependency).toHaveBeenCalledTimes(1);
  });

  it("calls onLinkDependency when 'Link as dependency…' is clicked", async () => {
    noDeps();
    const onLinkDependency = vi.fn();
    renderWithProviders(
      <RoadmapBarContextMenu
        {...baseProps}
        onLinkDependency={onLinkDependency}
      >
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );

    fireEvent.contextMenu(screen.getByTestId("bar"));
    const item = await screen.findByText(/link as dependency/i);
    fireEvent.click(item);

    await waitFor(() => {
      expect(onLinkDependency).toHaveBeenCalledTimes(1);
    });
  });

  it("shows BLOCKS and BLOCKED BY count header only when deps exist", async () => {
    withDeps();
    renderWithProviders(
      <RoadmapBarContextMenu {...baseProps}>
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );

    fireEvent.contextMenu(screen.getByTestId("bar"));

    // Header should appear with counts.
    expect(await screen.findByText(/BLOCKS 1/i)).toBeInTheDocument();
    expect(screen.getByText(/BLOCKED BY 1/i)).toBeInTheDocument();
  });

  it("does not show count header when there are no deps", async () => {
    noDeps();
    renderWithProviders(
      <RoadmapBarContextMenu {...baseProps}>
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );

    fireEvent.contextMenu(screen.getByTestId("bar"));

    // Wait for menu to open.
    await screen.findByText(/link as dependency/i);

    // No count header.
    expect(screen.queryByText(/BLOCKS/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/BLOCKED BY/i)).not.toBeInTheDocument();
  });

  it("disables 'Link as dependency…' and 'Add a dependency' when canEdit is false", async () => {
    noDeps();
    const onLinkDependency = vi.fn();
    renderWithProviders(
      <RoadmapBarContextMenu
        {...baseProps}
        canEdit={false}
        onLinkDependency={onLinkDependency}
      >
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );

    fireEvent.contextMenu(screen.getByTestId("bar"));
    const item = await screen.findByText(/link as dependency/i);

    // The item should have aria-disabled (Radix ContextMenuItem sets this).
    expect(item.closest("[aria-disabled]")).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    // Clicking a disabled item should NOT fire the callback.
    fireEvent.click(item);
    expect(onLinkDependency).not.toHaveBeenCalled();

    expect(screen.getByRole("menuitem", { name: "Add a dependency" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
  it("shows Move to row… only when given onMoveToRow, and runs it", async () => {
    noDeps();
    const onMoveToRow = vi.fn();
    const { unmount } = renderWithProviders(
      <RoadmapBarContextMenu {...baseProps} onMoveToRow={onMoveToRow}>
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );
    fireEvent.contextMenu(screen.getByTestId("bar"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Move to row…" }));
    expect(onMoveToRow).toHaveBeenCalledTimes(1);
    unmount();

    renderWithProviders(
      <RoadmapBarContextMenu {...baseProps}>
        <div data-testid="bar">Bar</div>
      </RoadmapBarContextMenu>,
      { queryClient: makeQueryClient() },
    );
    fireEvent.contextMenu(screen.getByTestId("bar"));
    await screen.findByRole("menuitem", { name: "Open detail" });
    expect(screen.queryByRole("menuitem", { name: "Move to row…" })).toBeNull();
  });
});
