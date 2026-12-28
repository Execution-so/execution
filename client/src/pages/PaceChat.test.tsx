import { isCloud } from "@/test/test-utils";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, act, waitFor, render } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { makeTestClient } from "@/test/make-test-client";
import type { WhereWereWe } from "@shared/pace-memory";

// jsdom doesn't ship window.matchMedia; AppLayout and other downstream hooks
// may call it. Keep a desktop-default matcher just like the widget test does.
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

// AppLayout pulls in workspace chrome we don't need to exercise here.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// TopbarSlot renders into a portal target AppLayout owns, stub it as a
// passthrough (mirrors Roadmap.test.tsx / DriftRadar.test.tsx) since AppLayout
// itself is mocked above and never mounts a TopbarSlotProvider.
vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// Mock the workflow stream hook (mirroring the widget test pattern). The
// __helpers let each test seed state, read calls, and reset between cases.
vi.mock("@/hooks/use-pace-workflow-stream", () => {
  type State = {
    status: "idle" | "thinking" | "streaming" | "done" | "error";
    workflow: unknown;
    toolEvents: unknown[];
    proposedActions: unknown[];
    finalText: string | null;
    error: { message: string; stage?: string } | null;
    orphanedActions: unknown[];
    prefersReducedMotion: boolean;
    conversationId: string | null;
    startWorkflow: (...args: unknown[]) => unknown;
    reset: () => void;
    resetConversation: (id: string | null) => void;
  };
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

// usePaceChat, stub history + the appendOptimisticUserMessage. A test seeds
// the thread through chatState.messages (mutated in place, so a re-render
// reads what it holds now).
const chatState: {
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; timestamp: string }>;
  loading: boolean;
} = { messages: [], loading: false };
const appendOptimisticUserMessageMock = vi.fn();
const loadHistoryMock = vi.fn();
const resetChatMock = vi.fn();
vi.mock("@/hooks/use-pace-chat", () => ({
  usePaceChat: () => ({
    messages: chatState.messages,
    isLoadingHistory: chatState.loading,
    historyLoaded: true,
    hasMore: false,
    isLoadingMore: false,
    suggestions: [
      { label: "What's at risk?", icon: "alert", query: "What's at risk?" },
    ],
    messagesEndRef: { current: null },
    messagesContainerRef: { current: null },
    scrollToBottom: vi.fn(),
    loadHistory: loadHistoryMock,
    loadOlderMessages: vi.fn(),
    appendOptimisticUserMessage: appendOptimisticUserMessageMock,
    handleApproveAction: vi.fn(),
    handleRejectAction: vi.fn(),
    resetChat: resetChatMock,
    setHistoryLoaded: vi.fn(),
  }),
  getPageContext: (path: string, search: string) => {
    const cleanSearch = search.startsWith("?") ? search.substring(1) : search;
    const pathname = cleanSearch ? `${path}?${cleanSearch}` : path;
    return { page: "PaceChatPage", section: "FullPage", pathname };
  },
}));

// Conversations hooks — drive sidebar state.
const useConversationsState: {
  data: Array<{ id: string; title: string | null; updatedAt: string }> | undefined;
} = { data: undefined };
const createConversationMutateAsync = vi.fn();
const createConversationState = { isPending: false };
vi.mock("@/hooks/use-pace-conversations", () => ({
  usePaceConversations: () => ({
    data: useConversationsState.data,
    isLoading: false,
  }),
  useCreateConversation: () => ({
    mutateAsync: createConversationMutateAsync,
    isPending: createConversationState.isPending,
  }),
  useDeleteConversation: () => ({ mutateAsync: vi.fn() }),
  useRenameConversation: () => ({ mutate: vi.fn() }),
}));

// usePaceEnabled: the workspace toggle is ON unless a test turns it off.
const paceState = { enabled: true };
vi.mock("@/hooks/use-pace-enabled", () => ({
  usePaceEnabled: () => paceState.enabled,
}));

// useAuth — provide a workspace so startWorkflow gets a workspaceId.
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
import * as workflowHook from "@/hooks/use-pace-workflow-stream";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __resetMockState = (workflowHook as any).__resetMockState as () => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __setMockState = (workflowHook as any).__setMockState as (
  next: Record<string, unknown>,
) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __getStartWorkflowMock = (workflowHook as any).__getStartWorkflowMock as () => ReturnType<typeof vi.fn>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const __getResetConversationMock = (workflowHook as any).__getResetConversationMock as () => ReturnType<typeof vi.fn>;

beforeEach(() => {
  __resetMockState();
  appendOptimisticUserMessageMock.mockReset();
  loadHistoryMock.mockReset();
  resetChatMock.mockReset();
  createConversationMutateAsync.mockReset();
  createConversationState.isPending = false;
  useConversationsState.data = undefined;
  chatState.messages.length = 0;
  chatState.loading = false;
  paceState.enabled = true;
  recapRequests = 0;
  // The where we left off card reads these on an empty thread; by default
  // the server has nothing to say.
  serveRecap(null);
});

const HOUR = 60 * 60 * 1000;
let recapRequests = 0;
function serveRecap(data: WhereWereWe | null) {
  server.use(
    http.get("*/api/users/me/preferences", () => HttpResponse.json({ success: true, data: {} })),
    http.get("*/api/workspaces/ws-1/pace-memory/where-were-we", () => {
      recapRequests++;
      return HttpResponse.json({ success: true, data });
    }),
  );
}
const staleConversation = { id: "conv-old", title: "Q4 hiring plan", updatedAt: new Date(Date.now() - 25 * HOUR).toISOString() };
const recapFor = (id: string): WhereWereWe => ({
  conversation: { id, title: "Q4 hiring plan", lastActiveAt: staleConversation.updatedAt },
  decisions: { total: 0, titles: [] },
  actions: { ran: 0, waiting: 0 },
  memories: { saved: 1, waiting: 0 },
});
const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));

describe("PaceChat (full page) — workflow integration", () => {
  it("composer submit calls workflowStream.startWorkflow (not legacy sendMessage) and optimistically appends the user bubble", async () => {
    useConversationsState.data = [
      { id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() },
    ];

    renderWithProviders(<PaceChat />);

    const input = screen.getByTestId("pace-composer") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "investigate this plan" } });
    const sendBtn = screen.getByLabelText("Send");
    act(() => {
      fireEvent.click(sendBtn);
    });

    const startWorkflow = __getStartWorkflowMock();
    await waitFor(() => expect(startWorkflow).toHaveBeenCalledTimes(1));
    expect(startWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "investigate this plan",
        workspaceId: "ws-1",
        conversationId: "conv-A",
        pageContext: expect.objectContaining({
          page: expect.any(String),
          section: expect.any(String),
          pathname: expect.any(String),
        }),
      }),
    );
    // User bubble is rendered optimistically while SSE round-trips.
    expect(appendOptimisticUserMessageMock).toHaveBeenCalledWith(
      "investigate this plan",
    );
  });

  it("keeps a failed first message in the composer and sends it once on retry", async () => {
    useConversationsState.data = [];
    createConversationMutateAsync.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ id: "new" });
    renderWithProviders(<PaceChat />);
    const input = screen.getByTestId("pace-composer");
    fireEvent.change(input, { target: { value: "What changed?" } });
    await act(async () => { fireEvent.click(screen.getByLabelText("Send")); });
    expect(input).toHaveValue("What changed?");
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
    expect(appendOptimisticUserMessageMock).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByLabelText("Send")); });
    expect(input).toHaveValue("");
    expect(__getStartWorkflowMock()).toHaveBeenCalledTimes(1);
  });

  it("keeps a newer draft while the first conversation opens and respects composing text", async () => {
    useConversationsState.data = [];
    let open!: (conv: { id: string }) => void;
    createConversationMutateAsync.mockReturnValueOnce(new Promise(resolve => { open = resolve; }));
    renderWithProviders(<PaceChat />);
    const input = screen.getByTestId("pace-composer");
    fireEvent.change(input, { target: { value: "First message" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(createConversationMutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Send"));
    fireEvent.change(input, { target: { value: "Second draft" } });
    await act(async () => open({ id: "new" }));
    expect(input).toHaveValue("Second draft");
    expect(__getStartWorkflowMock()).toHaveBeenCalledWith(expect.objectContaining({ message: "First message" }));
  });

  // A send right after New conversation landed in a second conversation (or the old one),
  // and the page then showed the empty new one (prod, 2026-11-28).
  it("sends nothing while a new conversation is still being created, and keeps the typed text", async () => {
    useConversationsState.data = [{ id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() }];
    createConversationState.isPending = true;

    renderWithProviders(<PaceChat />);
    const input = screen.getByTestId("pace-composer") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "too fast" } });
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
      fireEvent.click(screen.getByText(/What's at risk\?/));
    });

    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
    expect(createConversationMutateAsync).not.toHaveBeenCalled();
    expect(input.value).toBe("too fast");
    expect(screen.getByLabelText("Send")).toBeDisabled();
  });

  it("a suggestion chip starts a new conversation when the latest one is stale (over 24h old)", async () => {
    useConversationsState.data = [
      {
        id: "conv-old",
        title: "Old thread",
        updatedAt: new Date(Date.now() - 27 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ];
    createConversationMutateAsync.mockResolvedValue({ id: "conv-new" });

    renderWithProviders(<PaceChat />);

    // Control: the stale conversation is listed but never opened.
    expect(screen.getAllByTestId("pace-conversation-row")).toHaveLength(1);
    expect(loadHistoryMock).not.toHaveBeenCalledWith("conv-old");

    act(() => {
      fireEvent.click(screen.getByText(/What's at risk\?/));
    });

    const startWorkflow = __getStartWorkflowMock();
    await waitFor(() => expect(startWorkflow).toHaveBeenCalledTimes(1));
    expect(createConversationMutateAsync).toHaveBeenCalledTimes(1);
    expect(startWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "conv-new" }),
    );
  });

  it("switching active conversation calls workflowStream.resetConversation(newId) alongside resetChat + loadHistory", async () => {
    useConversationsState.data = [
      { id: "conv-A", title: "Conv A", updatedAt: new Date().toISOString() },
      { id: "conv-B", title: "Conv B", updatedAt: new Date().toISOString() },
    ];

    renderWithProviders(<PaceChat />);

    // First effect run binds to conv-A (the first conversation auto-selects).
    const resetConversation = __getResetConversationMock();
    await waitFor(() => expect(resetConversation).toHaveBeenCalledWith("conv-A"));
    // resetChat + loadHistory must have fired for the same id.
    expect(resetChatMock).toHaveBeenCalled();
    expect(loadHistoryMock).toHaveBeenCalledWith("conv-A");

    resetConversation.mockClear();
    resetChatMock.mockClear();
    loadHistoryMock.mockClear();

    // Click conv-B row in the sidebar (uses [data-testid="pace-conversation-row"]).
    const rows = screen.getAllByTestId("pace-conversation-row");
    act(() => {
      fireEvent.click(rows[1]); // conv-B is the second row
    });

    await waitFor(() => expect(resetConversation).toHaveBeenCalledWith("conv-B"));
    expect(resetChatMock).toHaveBeenCalled();
    expect(loadHistoryMock).toHaveBeenCalledWith("conv-B");
  });

  it("composer is disabled while workflowStream.status === 'streaming'", () => {
    useConversationsState.data = [
      { id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() },
    ];
    __setMockState({
      status: "streaming",
      workflow: {
        goal: "G",
        steps: [{ id: "s1", label: "L1" }],
        statusByStepId: { s1: "in_progress" },
        reasonByStepId: {},
      },
    });

    renderWithProviders(<PaceChat />);

    const input = screen.getByTestId("pace-composer") as HTMLInputElement;
    expect(input).toBeDisabled();
    expect(screen.getByLabelText("Send")).toBeDisabled();
  });

  it("F4 PR B: suggestion clicks send through the workflow stream", async () => {
    useConversationsState.data = [
      { id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() },
    ];
    renderWithProviders(<PaceChat />);
    const suggestionBtn = await screen.findByText(/what's at risk\?/i);
    act(() => {
      fireEvent.click(suggestionBtn);
    });
    await waitFor(() =>
      expect(__getStartWorkflowMock()).toHaveBeenCalledWith(
        expect.objectContaining({ message: "What's at risk?", conversationId: "conv-A" }),
      ),
    );
  });

  it("F4 PR B: suggestion chips are disabled while a turn runs", async () => {
    __setMockState({ status: "thinking" });
    renderWithProviders(<PaceChat />);
    const suggestionBtn = await screen.findByText(/what's at risk\?/i);
    expect(suggestionBtn.closest("button")).toBeDisabled();
  });
});

describe("PaceChat (full page) — prefill from URL search param", () => {
  // wouter's memoryLocation (used by renderWithProviders) attaches its own
  // searchHook that reads currentSearch from the in-memory URL. Passing
  // initialPath with a query string makes useSearch() return the search part,
  // so the prefill effect in PaceChatInner sees it on mount.
  it("seeds the composer from ?prefill= on mount (does not auto-send)", async () => {
    renderWithProviders(<PaceChat />, {
      initialPath: "/pace?prefill=Hello%20Pace",
    });

    const input = await waitFor(() => {
      const el = screen.getByTestId("pace-composer") as HTMLInputElement;
      expect(el.value).toBe("Hello Pace");
      return el;
    });

    // It must NOT have auto-sent.
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();

    // User edits the input — the prefill effect must NOT re-clobber the value.
    fireEvent.change(input, { target: { value: "edited" } });
    expect(input.value).toBe("edited");
    // Still no auto-send.
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
  });

  // protects=F3 8A: a second ?prefill= navigation while /pace is mounted seeds the composer again, in a fresh thread;
  // fails_when=the prefill is read once per mount, or a prefill lands in the resumed conversation;
  // no_claim=the overnight card's navigation itself (OvernightCards.test.tsx)
  it("applies a new prefill while mounted and does not resume the latest thread", async () => {
    useConversationsState.data = [{ id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() }];
    const loc = memoryLocation({ path: "/pace?prefill=First" });
    render(
      <QueryClientProvider client={makeTestClient()}>
        <Router hook={loc.hook} searchHook={loc.searchHook}>
          <PaceChat />
        </Router>
      </QueryClientProvider>,
    );
    const input = screen.getByTestId("pace-composer") as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("First"));
    act(() => loc.navigate("/pace?prefill=Second%20one"));
    await waitFor(() => expect(input.value).toBe("Second one"));
    expect(loadHistoryMock).not.toHaveBeenCalled();
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
  });

  // protects=F5 eng D7: a morning card's ?aboutAction=<id> seeds the observation prefill read from the server,
  // never sent; fails_when=the id is ignored, the text differs, or it auto-sends;
  // no_claim=the owner-only 404 itself (agent-actions.nightly.test.ts)
  it("seeds the overnight prefill from ?aboutAction= (does not auto-send)", async () => {
    server.use(
      http.get("*/api/workspaces/ws-1/agent-actions/card-1", () =>
        HttpResponse.json({ success: true, data: { id: "card-1", actionPayload: { source: "nightly_cycle", observation: "Two KRs stalled." } } }),
      ),
    );
    renderWithProviders(<PaceChat />, { initialPath: "/pace?aboutAction=card-1" });
    const input = screen.getByTestId("pace-composer") as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("Pace noticed overnight: Two KRs stalled. What's behind this?"));
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
  });

  // protects=a hidden or missing card seeds nothing; fails_when=a 404 or a non-nightly row fills the composer;
  // no_claim=none beyond protects
  it("seeds nothing when the ?aboutAction= read 404s or the row is not a nightly card", async () => {
    server.use(
      http.get("*/api/workspaces/ws-1/agent-actions/gone", () =>
        HttpResponse.json({ success: false, error: "Action not found" }, { status: 404 }),
      ),
      http.get("*/api/workspaces/ws-1/agent-actions/chat-1", () =>
        HttpResponse.json({ success: true, data: { id: "chat-1", actionPayload: { observation: "Not nightly." } } }),
      ),
    );
    for (const id of ["gone", "chat-1"]) {
      const { unmount } = renderWithProviders(<PaceChat />, { initialPath: `/pace?aboutAction=${id}` });
      await new Promise((r) => setTimeout(r, 50));
      expect((screen.getByTestId("pace-composer") as HTMLInputElement).value).toBe("");
      unmount();
    }
  });

  // protects=F5 6A + eng D4: the Memory page's Discuss passes ?aboutMemory=<id>; the row is read from the server
  // and seeds the wrong-memory prefill, trailing space included, never sent;
  // fails_when=the id is ignored, the template differs, or it auto-sends;
  // no_claim=the window visibility 404 itself (pace-memory route suites)
  it.runIf(isCloud)("seeds the wrong-memory prefill from ?aboutMemory= (does not auto-send)", async () => {
    server.use(
      http.get("*/api/workspaces/ws-1/pace-memory/mem-1", () =>
        HttpResponse.json({ success: true, data: { id: "mem-1", content: "Billing runs on Fridays." } }),
      ),
    );
    renderWithProviders(<PaceChat />, { initialPath: "/pace?aboutMemory=mem-1" });
    const input = screen.getByTestId("pace-composer") as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('This memory looks wrong: "Billing runs on Fridays." '));
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
  });

  // protects=a hidden or missing memory seeds nothing; fails_when=a 404 fills the composer; no_claim=none
  it("seeds nothing when the ?aboutMemory= read 404s", async () => {
    server.use(
      http.get("*/api/workspaces/ws-1/pace-memory/gone", () =>
        HttpResponse.json({ success: false, error: "Not found" }, { status: 404 }),
      ),
    );
    renderWithProviders(<PaceChat />, { initialPath: "/pace?aboutMemory=gone" });
    await new Promise((r) => setTimeout(r, 50));
    expect((screen.getByTestId("pace-composer") as HTMLInputElement).value).toBe("");
  });

  // protects=a sidebar nudge's text seeds the composer from the history entry, so no workspace text sits in an address PostHog records;
  // fails_when=the nudge's text is dropped on the way to Pace, or is sent without the person pressing send
  it("seeds the composer from the history entry a nudge leaves (does not auto-send)", async () => {
    window.history.replaceState({ prefill: "ARR is behind by 12 points" }, "", "/pace");
    try {
      renderWithProviders(<PaceChat />, { initialPath: "/pace" });
      await waitFor(() =>
        expect((screen.getByTestId("pace-composer") as HTMLInputElement).value).toBe("ARR is behind by 12 points"),
      );
      expect(window.location.search).toBe("");
      expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("ignores a history entry whose prefill is not text", async () => {
    window.history.replaceState({ prefill: { text: "no" } }, "", "/pace");
    try {
      renderWithProviders(<PaceChat />, { initialPath: "/pace" });
      await new Promise((r) => setTimeout(r, 50));
      expect((screen.getByTestId("pace-composer") as HTMLInputElement).value).toBe("");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("does not seed the composer when ?prefill= is absent", async () => {
    renderWithProviders(<PaceChat />);

    const input = screen.getByTestId("pace-composer") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(__getStartWorkflowMock()).not.toHaveBeenCalled();
  });
});

// Task 15 (rebrand phase 3, spec 6.7): the editorial-kit restyle. `renderPace`
// seeds the conversations list + the workspace integrations fetch (real
// endpoint, real shape: `{ success, data: IntegrationItem[] }` with
// `integrationType`/`status: "active"`, see `use-integrations.ts`, not the
// brief's `{type, status: "connected"}` sketch) so both new assertions run
// against what the page actually renders. The 429/budget case needs the real
// (unmocked) usePaceWorkflowStream hook hitting the real chat endpoint, so it
// lives in its own file (PaceChat.budget.test.tsx) rather than here.
type RenderPaceOptions = {
  conversations?: Array<{ id: string; title: string | null; updatedAt: string }>;
  integrations?: Array<{ integrationType: string; status: string }>;
};

function renderPace(opts: RenderPaceOptions = {}) {
  useConversationsState.data =
    opts.conversations ??
    [{ id: "conv-A", title: "Existing", updatedAt: new Date().toISOString() }];
  server.use(
    http.get("*/integrations", () =>
      HttpResponse.json({
        success: true,
        data: (opts.integrations ?? []).map((i, idx) => ({
          id: `int-${idx}`,
          workspaceId: "ws-1",
          integrationType: i.integrationType,
          integrationName: null,
          status: i.status,
          configuration: {},
          lastSyncedAt: null,
          hasCredentials: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })),
      }),
    ),
  );
  return renderWithProviders(<PaceChat />, { queryClient: makeTestClient() });
}

describe("PaceChat (full page), editorial kit restyle (Task 15, spec 6.7)", () => {
  it("labels the search and the composer, and shows the sources stamp when an integration is connected", async () => {
    renderPace({ integrations: [{ integrationType: "linear", status: "active" }] });
    expect(await screen.findByLabelText("Search conversations")).toBeInTheDocument();
    expect(screen.getByLabelText("Ask Pace")).toHaveAttribute(
      "placeholder",
      "Ask Pace about the quarter",
    );
    expect(await screen.findByText("SOURCES LIVE")).toBeInTheDocument();
  });

  it("empty: suggestion chips over the composer", async () => {
    renderPace({ conversations: [] });
    expect(
      await screen.findByText("Ask Pace anything about the quarter."),
    ).toBeInTheDocument();
  });
});

// protects=one 24 hour number (WHERE_WERE_WE_AFTER_MS) decides when /pace reopens the last conversation;
// fails_when=the resume window moves off 24 hours in either direction
describe("PaceChat (full page), the resume window", () => {
  it("reopens a conversation 23 hours old and leaves one 25 hours old closed", async () => {
    useConversationsState.data = [{ id: "conv-23", title: "Fresh", updatedAt: new Date(Date.now() - 23 * HOUR).toISOString() }];
    const first = renderWithProviders(<PaceChat />);
    await waitFor(() => expect(loadHistoryMock).toHaveBeenCalledWith("conv-23"));
    first.unmount();

    loadHistoryMock.mockClear();
    useConversationsState.data = [staleConversation];
    renderWithProviders(<PaceChat />);
    await settle();
    expect(loadHistoryMock).not.toHaveBeenCalledWith("conv-old");
  });
});

// protects=the where we left off card (spec where-were-we 3.1) sits on an empty, unseeded thread with Pace on,
// opens the last conversation through the sidebar's own path, and leaves once the thread has a message;
// fails_when=it shows over a transcript, a prefill, an aboutMemory seed or with Pace off, or stays after the first send;
// no_claim=the card's lines and buttons (WhereWereWe.test.tsx), the server's 24 hour null (where-were-we.test.ts)
describe("PaceChat (full page), where we left off", () => {
  it.runIf(isCloud)("shows on an empty thread past the window, and Pick up opens that conversation", async () => {
    serveRecap(recapFor("conv-old"));
    useConversationsState.data = [staleConversation];
    renderWithProviders(<PaceChat />);
    expect(await screen.findByTestId("where-were-we")).toBeInTheDocument();
    expect(loadHistoryMock).not.toHaveBeenCalledWith("conv-old");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Pick up that conversation" }));
    });
    await waitFor(() => expect(loadHistoryMock).toHaveBeenCalledWith("conv-old"));
    expect(__getResetConversationMock()).toHaveBeenCalledWith("conv-old");
  });

  it.runIf(isCloud)("shows over the greeting of a new conversation, not over a transcript", async () => {
    serveRecap(recapFor("conv-old"));
    useConversationsState.data = [staleConversation];
    chatState.messages.push({ id: "greeting", role: "assistant", content: "Hey!", timestamp: "09:00" });
    const first = renderWithProviders(<PaceChat />);
    expect(await screen.findByTestId("where-were-we")).toBeInTheDocument();
    first.unmount();

    chatState.messages.push({ id: "m-1", role: "user", content: "Where are we on hiring?", timestamp: "09:01" });
    recapRequests = 0;
    const second = renderWithProviders(<PaceChat />);
    await settle();
    expect(screen.queryByTestId("where-were-we")).toBeNull();
    second.unmount();

    // A transcript still loading (picked from the sidebar) is not an empty thread either.
    chatState.messages.length = 0;
    chatState.loading = true;
    renderWithProviders(<PaceChat />);
    await settle();
    expect(screen.queryByTestId("where-were-we")).toBeNull();
    expect(recapRequests).toBe(0);
  });

  it.runIf(isCloud)("stays away when the composer is seeded or Pace is off", async () => {
    serveRecap(recapFor("conv-old"));
    // The seed reads answer slowly, so a card that waited only for the seeded
    // text would be on screen when the check runs.
    const slow = () => new Promise((r) => setTimeout(r, 300));
    server.use(
      http.get("*/api/workspaces/ws-1/pace-memory/mem-1", async () => {
        await slow();
        return HttpResponse.json({ success: true, data: { id: "mem-1", content: "Billing runs on Fridays." } });
      }),
      http.get("*/api/workspaces/ws-1/agent-actions/card-1", async () => {
        await slow();
        return HttpResponse.json({ success: true, data: { id: "card-1", actionPayload: { source: "nightly_cycle", observation: "Two KRs stalled." } } });
      }),
    );
    useConversationsState.data = [staleConversation];
    for (const path of ["/pace?prefill=Hello", "/pace?aboutMemory=mem-1", "/pace?aboutAction=card-1"]) {
      const { unmount } = renderWithProviders(<PaceChat />, { initialPath: path });
      await settle();
      expect(screen.queryByTestId("where-were-we")).toBeNull();
      unmount();
    }
    paceState.enabled = false;
    renderWithProviders(<PaceChat />);
    await settle();
    expect(screen.queryByTestId("where-were-we")).toBeNull();
    expect(recapRequests).toBe(0);
  });

  it.runIf(isCloud)("leaves after the first send", async () => {
    serveRecap(recapFor("conv-old"));
    useConversationsState.data = [staleConversation];
    createConversationMutateAsync.mockResolvedValue({ id: "conv-new" });
    appendOptimisticUserMessageMock.mockImplementation((content: string) =>
      chatState.messages.push({ id: "optimistic", role: "user", content, timestamp: "09:02" }),
    );
    renderWithProviders(<PaceChat />);
    expect(await screen.findByTestId("where-were-we")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("pace-composer"), { target: { value: "Hiring first" } });
    act(() => {
      fireEvent.click(screen.getByLabelText("Send"));
    });
    await waitFor(() => expect(appendOptimisticUserMessageMock).toHaveBeenCalledWith("Hiring first"));
    await waitFor(() => expect(screen.queryByTestId("where-were-we")).toBeNull());
  });
});
