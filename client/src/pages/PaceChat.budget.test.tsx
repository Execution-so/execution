import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { makeTestClient } from "@/test/make-test-client";

/**
 * Task 15 (rebrand phase 3, spec 6.7), the 429/budget composer state.
 *
 * This lives in its own file, separate from PaceChat.test.tsx, because that
 * file's module-level `vi.mock("@/hooks/use-pace-workflow-stream", ...)`
 * replaces the hook with a fake that never fetches anything, fine for the
 * status-driven UI tests there, but it means the composer's real submit path
 * (workflowStream.startWorkflow's persist step, which POSTs to the real
 * `/api/pulse/chat` endpoint from use-pace-chat.ts) never runs. To exercise
 * the real 429 handling end to end, this file leaves usePaceWorkflowStream
 * unmocked and lets MSW intercept the real fetch.
 */

if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// use-pace-workflow-stream is intentionally NOT mocked here, the real hook
// drives the composer submit and hits the real /api/pulse/chat endpoint.

vi.mock("@/hooks/use-pace-chat", () => ({
  usePaceChat: () => ({
    messages: [],
    isLoadingHistory: false,
    historyLoaded: true,
    hasMore: false,
    isLoadingMore: false,
    suggestions: [],
    messagesEndRef: { current: null },
    messagesContainerRef: { current: null },
    scrollToBottom: vi.fn(),
    loadHistory: vi.fn(),
    loadOlderMessages: vi.fn(),
    appendOptimisticUserMessage: vi.fn(),
    appendAssistantMessage: vi.fn(),
    handleApproveAction: vi.fn(),
    handleRejectAction: vi.fn(),
    resetChat: vi.fn(),
    setHistoryLoaded: vi.fn(),
  }),
  getPageContext: (path: string) => ({ page: "Pace", section: "AI Assistant", pathname: path }),
}));

vi.mock("@/hooks/use-pace-conversations", () => ({
  usePaceConversations: () => ({
    data: [{ id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() }],
    isLoading: false,
  }),
  useCreateConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteConversation: () => ({ mutateAsync: vi.fn() }),
  useRenameConversation: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/hooks/use-pace-enabled", () => ({
  usePaceEnabled: () => true,
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: { id: "ws-1", name: "Test Workspace" },
    user: { id: "u-1", fullName: "Tester" },
  }),
}));

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import { renderWithProviders } from "@/test/test-utils";
import PaceChat from "./PaceChat";

describe("PaceChat (full page), 429 budget state (Task 15, spec 6.7)", () => {
  it("shows the budget message and an Upgrade link when the chat endpoint returns 429", async () => {
    server.use(
      http.post("/api/pulse/chat", () =>
        HttpResponse.json({ success: false, error: "AI token limit reached" }, { status: 429 }),
      ),
      http.get("*/integrations", () => HttpResponse.json({ success: true, data: [] })),
    );

    renderWithProviders(<PaceChat />, { queryClient: makeTestClient() });

    const input = await screen.findByLabelText("Ask Pace");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(
      await screen.findByText("Pace is out of budget for this month."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upgrade" })).toBeInTheDocument();
  });
});
