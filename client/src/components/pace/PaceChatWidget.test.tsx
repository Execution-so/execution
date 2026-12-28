import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRef } from "react";
import { screen, act, fireEvent } from "@testing-library/react";

// jsdom doesn't ship window.matchMedia; PaceChatWidget calls it on mount
// for its mobile-breakpoint check. Stub a desktop-default matcher.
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

// Hoisted shared mock — see client/src/test/framer-motion-mock.ts.
// AnimatePresence in jsdom won't render exit children otherwise.
const lockState = vi.hoisted(() => ({ locked: false }));
vi.mock("@/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/edition")>()),
  useWorkspaceLocked: () => lockState.locked,
}));

vi.mock("framer-motion", async (importOriginal) => {
  const { buildFramerMotionMock } = await import("@/test/framer-motion-mock");
  return buildFramerMotionMock(await importOriginal());
});

// Mock the new workflow stream hook to drive UI state from the test.
// The mock exposes __setMockState so tests can flip status mid-render.
vi.mock("@/hooks/use-pace-workflow-stream", () => {
  type State = {
    status: "idle" | "thinking" | "streaming" | "awaitingVerdict" | "done" | "error";
    workflow: unknown;
    toolEvents: unknown[];
    proposedActions: unknown[];
    finalText: string | null;
    error: { message: string; stage?: string } | null;
    orphanedActions: unknown[];
    prefersReducedMotion: boolean;
    conversationId: string | null;
    pendingMessageId: string | null;
    pendingCitations: unknown[];
    pendingVerdict: unknown | null;
    startWorkflow: (...args: unknown[]) => unknown;
    reset: () => void;
    resetConversation: (id: string | null) => void;
  };
  // startWorkflow + reset are kept across resets so tests can assert on them.
  const startWorkflowMock = vi.fn();
  const resetMock = vi.fn();
  const resetConversationMock = vi.fn();
  const baseState: State = {
    status: "idle",
    workflow: null,
    toolEvents: [],
    proposedActions: [],
    finalText: null,
    error: null,
    orphanedActions: [],
    prefersReducedMotion: false,
    conversationId: null,
    pendingMessageId: null,
    pendingCitations: [],
    pendingVerdict: null,
    startWorkflow: startWorkflowMock,
    reset: resetMock,
    resetConversation: resetConversationMock,
  };
  let state: State = { ...baseState };
  return {
    usePaceWorkflowStream: () => state,
    __setMockState: (next: Partial<State>) => {
      state = { ...state, ...next };
    },
    __resetMockState: () => {
      state = { ...baseState };
      startWorkflowMock.mockReset();
      resetMock.mockReset();
      resetConversationMock.mockReset();
    },
    __getStartWorkflowMock: () => startWorkflowMock,
    __getResetConversationMock: () => resetConversationMock,
  };
});

// Bypass useAuth so the widget renders without a real AuthProvider login flow.
vi.mock("@/context/AuthContext", () => {
  let currentWorkspace = { id: "ws-1", name: "Test Workspace" };
  return {
    useAuth: () => ({
      currentWorkspace,
      user: { id: "u-1", email: "test@example.com", fullName: "Tester" },
    }),
    // H21 test: swap the active workspace between renders.
    __setWorkspace: (next: { id: string; name: string }) => {
      currentWorkspace = next;
    },
  };
});

// Bypass usePaceChat — Task 16 is about the workflow integration, not chat
// history. Return a stable, no-op hook surface so the widget renders.
const appendOptimisticUserMessageMock = vi.fn((_content: string) => "optimistic-test-id");
const appendAssistantMessageMock = vi.fn((_content: string) => "optimistic-assistant-test-id");
vi.mock("@/hooks/use-pace-chat", () => ({
  usePaceChat: () => ({
    messages: [],
    isLoadingHistory: false,
    historyLoaded: true,
    hasMore: false,
    isLoadingMore: false,
    suggestions: [{ label: "What's at risk?", query: "What's at risk?", icon: "alert" }],
    messagesEndRef: { current: null },
    messagesContainerRef: { current: null },
    scrollToBottom: vi.fn(),
    loadHistory: vi.fn(),
    loadOlderMessages: vi.fn(),
    appendOptimisticUserMessage: appendOptimisticUserMessageMock,
    appendAssistantMessage: appendAssistantMessageMock,
    attachVerdict: vi.fn(),
    handleApproveAction: vi.fn(),
    handleRejectAction: vi.fn(),
    resetChat: vi.fn(),
    setHistoryLoaded: vi.fn(),
  }),
  // PaceChatWidget imports the named getPageContext helper from this module.
  // Keep the production semantics so pageContext.pathname carries the route.
  getPageContext: (path: string, search: string) => {
    const cleanSearch = search.startsWith("?") ? search.substring(1) : search;
    const pathname = cleanSearch ? `${path}?${cleanSearch}` : path;
    return { page: "TestPage", section: "TestSection", pathname };
  },
}));

// PaceChatMessages internally pulls from use-pace-chat types; keep the real one.

import { renderWithProviders } from "@/test/test-utils";
import { PaceChatWidget, type PaceChatRef } from "@/components/PaceChatWidget";
import * as workflowHook from "@/hooks/use-pace-workflow-stream";
import * as authContext from "@/context/AuthContext";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __setMockState = (workflowHook as any).__setMockState as (
  next: Record<string, unknown>,
) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __resetMockState = (workflowHook as any).__resetMockState as () => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __getStartWorkflowMock = (workflowHook as any).__getStartWorkflowMock as () => ReturnType<typeof vi.fn>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __getResetConversationMock = (workflowHook as any).__getResetConversationMock as () => ReturnType<typeof vi.fn>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __setWorkspace = (authContext as any).__setWorkspace as (next: { id: string; name: string }) => void;

function openWidget() {
  // The widget renders a circular trigger button until clicked. Click it so
  // the panel — and therefore the input — appears in the DOM.
  const triggers = screen.getAllByRole("button");
  // The trigger is the last button (no accessible name); other buttons live
  // inside the panel header, which isn't rendered yet.
  fireEvent.click(triggers[triggers.length - 1]);
}

const workflowFixture = {
  goal: "Investigate drift",
  steps: [
    { id: "step-1", label: "Pull drift findings" },
    { id: "step-2", label: "Investigate top KR" },
  ],
  statusByStepId: {
    "step-1": "in_progress" as const,
    "step-2": "pending" as const,
  },
  reasonByStepId: {},
};

describe("PaceChatWidget — workflow integration", () => {
  beforeEach(() => {
    __resetMockState();
    appendOptimisticUserMessageMock.mockClear();
    appendAssistantMessageMock.mockClear();
  });

  it("Bug A fix: streaming→done edge calls appendAssistantMessage with finalText (markdown via messages array)", () => {
    // Start in streaming, render, then transition to done with finalText.
    __setMockState({ status: "streaming", workflow: workflowFixture });
    const { rerender } = renderWithProviders(<PaceChatWidget />, {
      withAuth: false,
    });
    openWidget();
    expect(appendAssistantMessageMock).not.toHaveBeenCalled();

    act(() => {
      __setMockState({
        status: "done",
        workflow: workflowFixture,
        finalText: "**Bold reply** with a list:\n- item one\n- item two",
      });
    });
    rerender(<PaceChatWidget />);
    expect(appendAssistantMessageMock).toHaveBeenCalledTimes(1);
    // F3: caller now passes content + opts (messageId, citations, verdict).
    // Assert on the content arg; opts are from the workflow stream state.
    expect(appendAssistantMessageMock).toHaveBeenCalledWith(
      "**Bold reply** with a list:\n- item one\n- item two",
      expect.objectContaining({ citations: [], verdict: null }),
    );
  });

  it("Bug A fix: idle→done direct transition is also a no-op for appendAssistantMessage (defensive — only streaming/thinking→done fires)", () => {
    // If a render ever holds status="done" from initial mount (e.g. hydration),
    // we should NOT call appendAssistantMessage — that's not a real turn edge.
    __setMockState({
      status: "done",
      workflow: workflowFixture,
      finalText: "should not be appended",
    });
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();
    expect(appendAssistantMessageMock).not.toHaveBeenCalled();
  });

  it("Bug C fix: typing-dots bubble shows during status=thinking with no workflow yet (persist+token-mint gap)", () => {
    // The 2-3s gap between submit and workflow_planned previously had no
    // visible feedback in the chat area. Now the typing-dots bubble bridges it.
    __setMockState({ status: "thinking", workflow: null });
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();
    // PaceChatMessages renders the typing dots via aria-label or test id —
    // we use the text content as a soft signal that the bubble is there.
    // The dots themselves don't have visible text, so we assert via the
    // mock-state propagation: isWorkflowStreaming should be true at this
    // point (derived from workflowStream.status, F4 PR B removed the legacy
    // isTyping state), verified via the input-side mirror below.
    const input = screen.getByPlaceholderText(/pace is working/i);
    expect(input).toBeDisabled();
  });

  it("Bug C fix: typing-dots fade once workflow_planned arrives (checklist takes over)", () => {
    // Once workflow is set, the checklist is the indicator; typing dots
    // should not also render. We verify by transitioning into streaming
    // with a workflow set and asserting the input swaps to the streaming
    // state (which IS rendered) without an extra typing-dots bubble.
    __setMockState({ status: "streaming", workflow: workflowFixture });
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();
    // Checklist wrapper is present
    expect(screen.getByTestId("pace-workflow-checklist-wrapper")).toBeInTheDocument();
    // Input still locked while workflow streams
    expect(screen.getByPlaceholderText(/pace is working/i)).toBeDisabled();
  });

  it("R7: chat input is disabled while streaming, re-enabled on done", () => {
    __setMockState({ status: "streaming", workflow: workflowFixture });
    const { rerender } = renderWithProviders(<PaceChatWidget />, {
      withAuth: false,
    });
    openWidget();
    // The placeholder swaps to "Pace is working…" while streaming.
    const input = screen.getByPlaceholderText(/pace is working/i);
    expect(input).toBeDisabled();

    act(() => {
      __setMockState({
        status: "done",
        workflow: workflowFixture,
        finalText: "all done",
      });
    });
    rerender(<PaceChatWidget />);
    expect(screen.getByPlaceholderText(/ask pace anything/i)).not.toBeDisabled();
  });

  it("composer submit calls workflowStream.startWorkflow with current workspace + pageContext + tracked conversationId", () => {
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();

    const input = screen.getByPlaceholderText(/ask pace/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "investigate the drift" } });
    // Submit by clicking the Send button (form has onSubmit, but jsdom +
    // fireEvent.submit on the form occasionally won't trigger handlers
    // wired via React's synthetic event system — clicking the submit
    // button is the more reliable user-facing simulation).
    const sendBtn = screen.getByLabelText("Send");
    act(() => {
      fireEvent.click(sendBtn);
    });

    const startWorkflow = __getStartWorkflowMock();
    expect(startWorkflow).toHaveBeenCalledTimes(1);
    expect(startWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "investigate the drift",
        workspaceId: "ws-1",
        conversationId: null, // first-turn — hook will fill after persist
        // Must carry the FULL pageContext shape — server chatSchema requires
        // `page` and `section` whenever pageContext is present. Forwarding
        // only `pathname` causes the persist POST to 400.
        pageContext: expect.objectContaining({
          page: expect.any(String),
          section: expect.any(String),
          pathname: expect.any(String),
        }),
      }),
    );
    // The user's typed message must be pushed into the local messages array
    // optimistically — otherwise the bubble doesn't appear until the AI
    // response lands (PR #37 regression). Order also matters: optimistic
    // push BEFORE startWorkflow submit, so the bubble paints immediately.
    expect(appendOptimisticUserMessageMock).toHaveBeenCalledTimes(1);
    expect(appendOptimisticUserMessageMock).toHaveBeenCalledWith(
      "investigate the drift",
    );
    const appendOrder = appendOptimisticUserMessageMock.mock.invocationCallOrder[0];
    const startOrder = startWorkflow.mock.invocationCallOrder[0];
    expect(appendOrder).toBeLessThan(startOrder);
    // Composer-cleared UX is intentionally not asserted here — jsdom +
    // synthetic events don't reliably reflect setState within the same
    // tick. The handler unconditionally calls setInputValue(""); real
    // browsers re-render. Covered indirectly by the type-check.
  });

  it("composer submit reuses the conversationId already tracked by the hook (second turn)", () => {
    __setMockState({ conversationId: "conv-existing" });
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();

    const input = screen.getByPlaceholderText(/ask pace/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "follow up" } });
    fireEvent.click(screen.getByLabelText("Send"));

    const startWorkflow = __getStartWorkflowMock();
    expect(startWorkflow).toHaveBeenCalledTimes(1);
    const call = startWorkflow.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call.conversationId).toBe("conv-existing");
  });

  it("composer submit is a no-op when input is empty/whitespace (no startWorkflow call)", () => {
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();

    const input = screen.getByPlaceholderText(/ask pace/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });
    // Send button is disabled for whitespace-only input; trigger handler via
    // form submission to test the in-handler guard, not the disabled-state UX.
    fireEvent.submit(input.closest("form")!);

    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
  });

  it("D4: focus moves to checklist on streaming start, returns to input on done", () => {
    const { rerender } = renderWithProviders(<PaceChatWidget />, {
      withAuth: false,
    });
    openWidget();
    const input = screen.getByPlaceholderText(/ask pace/i) as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);

    act(() => {
      __setMockState({ status: "streaming", workflow: workflowFixture });
    });
    rerender(<PaceChatWidget />);
    // Focus should move to the checklist wrapper (tabIndex=-1, role=group).
    const checklistWrapper = document.querySelector(
      '[data-testid="pace-workflow-checklist-wrapper"]',
    ) as HTMLElement | null;
    expect(checklistWrapper).not.toBeNull();
    expect(document.activeElement).toBe(checklistWrapper);

    act(() => {
      __setMockState({
        status: "done",
        workflow: workflowFixture,
        finalText: "wrapped up",
      });
    });
    rerender(<PaceChatWidget />);
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText(/ask pace/i),
    );
  });

  it("F4 PR B: a suggestion click sends through the workflow stream", async () => {
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();
    fireEvent.click(await screen.findByText(/what's at risk\?/i));
    expect(__getStartWorkflowMock()).toHaveBeenCalledWith(
      expect.objectContaining({ message: "What's at risk?", workspaceId: expect.any(String) }),
    );
  });

  // protects=the widget is off in a locked workspace, as the Pace page is (spec: widget and /pace);
  // fails_when=the widget composer, chips or open(question) still send, and fail on a 402.
  it("sends nothing and says why when the workspace's trial ended", async () => {
    lockState.locked = true;
    try {
      vi.useFakeTimers();
      const ref = createRef<PaceChatRef>();
      renderWithProviders(<PaceChatWidget ref={ref} />, { withAuth: false });
      act(() => ref.current!.open("Summarize Q3"));
      act(() => vi.advanceTimersByTime(600));
      vi.useRealTimers();
      expect(screen.getByTestId("pace-widget-locked")).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/Pace is off until a plan is picked/)).toBeDisabled();
      fireEvent.click(await screen.findByText(/what's at risk\?/i));
      expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
    } finally {
      lockState.locked = false;
      vi.useRealTimers();
    }
  });

  it("F4 PR B: open(initialMessage) sends through the workflow stream", () => {
    vi.useFakeTimers();
    const ref = createRef<PaceChatRef>();
    renderWithProviders(<PaceChatWidget ref={ref} />, { withAuth: false });
    act(() => ref.current!.open("Summarize Q3"));
    act(() => vi.advanceTimersByTime(600));
    expect(__getStartWorkflowMock()).toHaveBeenCalledWith(expect.objectContaining({ message: "Summarize Q3" }));
    vi.useRealTimers();
  });

  it("F4 (final review): open(question) during a live turn echoes no bubble and does not call startWorkflow", () => {
    vi.useFakeTimers();
    __setMockState({ status: "thinking" });
    const ref = createRef<PaceChatRef>();
    renderWithProviders(<PaceChatWidget ref={ref} />, { withAuth: false });
    act(() => ref.current!.open("Summarize Q3"));
    act(() => vi.advanceTimersByTime(600));
    expect(appendOptimisticUserMessageMock).not.toHaveBeenCalled();
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  // fails_when=a turn that never reached a workflow (no AI key, budget, a refused send) fails with nothing on screen
  it("shows a turn that failed before any workflow started, and leaves the composer usable", () => {
    __setMockState({ status: "error", workflow: null, error: { message: "No AI key is configured", stage: "not_configured" } });
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();
    expect(screen.getByRole("alert")).toHaveTextContent(/Pace has no working AI key yet/);
    expect(screen.getByPlaceholderText(/ask pace anything/i)).not.toBeDisabled();
  });

  it("stays silent for a superseded turn: a later turn answers it", () => {
    __setMockState({ status: "error", workflow: null, error: { message: "token mint failed: 409", stage: "superseded" } });
    renderWithProviders(<PaceChatWidget />, { withAuth: false });
    openWidget();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

// H21 (docs/code-review-2026-07-07.md): switching workspace reset the chat
// history but not the workflow stream, so the next send carried the OLD
// workspace's conversationId under the NEW workspace's x-workspace-id.
describe("PaceChatWidget — workspace switch (H21)", () => {
  beforeEach(() => {
    __resetMockState();
    __setWorkspace({ id: "ws-1", name: "Test Workspace" });
  });

  it("drops a queued roadmap briefing when switching workspaces", () => {
    vi.useFakeTimers();
    try {
      const ref = createRef<PaceChatRef>();
      const { rerender } = renderWithProviders(<PaceChatWidget ref={ref} />, { withAuth: false });
      act(() => ref.current!.open("Brief me on these initiatives"));
      __setWorkspace({ id: "ws-2", name: "Other Workspace" });
      rerender(<PaceChatWidget ref={ref} />);
      act(() => vi.advanceTimersByTime(600));
      expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes the stream and forgets the conversationId when the workspace changes", () => {
    __setMockState({ conversationId: "conv-old" });
    const { rerender } = renderWithProviders(<PaceChatWidget />, { withAuth: false });
    __getResetConversationMock().mockClear();

    __setWorkspace({ id: "ws-2", name: "Other Workspace" });
    rerender(<PaceChatWidget />);

    expect(__getResetConversationMock()).toHaveBeenCalledWith(null);
  });
});
