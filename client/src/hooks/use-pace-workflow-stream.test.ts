import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MockEventSource } from "@/test/mock-event-source";
import { usePaceWorkflowStream } from "./use-pace-workflow-stream";

// Mock fetch for POST /chat + POST /chat/stream/token
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
vi.stubGlobal("EventSource", MockEventSource);

const successfulPersist = () =>
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { messageId: "msg-1", conversationId: "conv-1" } }),
  });
const successfulTokenMint = () =>
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { streamToken: "fake-token", expiresIn: 60 } }),
  });

// The hook calls useQueryClient() to invalidate the Initiatives/Roadmap
// queries after a create_initiative/create_okr tool_completed (backlog 26b) - every
// renderHook needs a QueryClientProvider ancestor. `queryClient` is
// module-level so tests can spy on invalidateQueries.
let queryClient: QueryClient;
function Wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  fetchMock.mockReset();
  MockEventSource.__lastInstance = null;
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

describe("usePaceWorkflowStream", () => {
  it("workflow_planned event populates workflow state with goal + steps", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });

    await act(async () => {
      await result.current.startWorkflow({
        message: "investigate this plan",
        conversationId: "conv-1",
        workspaceId: "ws-1",
        pageContext: { pathname: "/plans/plan-1" },
      });
    });

    act(() => {
      MockEventSource.__lastInstance?.__emit("workflow_planned", {
        workflowId: "wf-1",
        goal: "Investigate drift",
        steps: [
          { id: "step-1", label: "Pull drift findings" },
          { id: "step-2", label: "Investigate top KR" },
        ],
      });
    });

    expect(result.current.workflow?.goal).toBe("Investigate drift");
    expect(result.current.workflow?.steps).toHaveLength(2);
    expect(result.current.status).toBe("streaming");
  });

  it("step_updated mutates statusByStepId; recovery heuristic auto-completes prior in_progress step", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("workflow_planned", {
        workflowId: "wf-1",
        goal: "test goal min ten chars long",
        steps: [
          { id: "step-1", label: "First step label" },
          { id: "step-2", label: "Second step label" },
          { id: "step-3", label: "Third step label" },
        ],
      });
    });

    // step-1 starts (in_progress) — no prior in_progress to recover
    act(() =>
      MockEventSource.__lastInstance?.__emit("step_updated", {
        stepId: "step-1",
        status: "in_progress",
      }),
    );
    expect(result.current.workflow?.statusByStepId["step-1"]).toBe("in_progress");

    // step-2 starts WITHOUT step-1 completing first → recovery heuristic
    act(() =>
      MockEventSource.__lastInstance?.__emit("step_updated", {
        stepId: "step-2",
        status: "in_progress",
      }),
    );
    expect(result.current.workflow?.statusByStepId["step-1"]).toBe("completed"); // auto-recovered
    expect(result.current.workflow?.statusByStepId["step-2"]).toBe("in_progress");
  });

  it("onerror → status:error; no resume attempt (v1 graceful failure)", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => MockEventSource.__lastInstance?.__emit("error", {}));

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBeDefined();
    expect(MockEventSource.__lastInstance?.readyState).toBe(2); // CLOSED
  });

  it("codex X9 orphan recovery: on error, fetches pending agent_actions for conversation", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    // H20: the only mounted list route is the workspace-scoped one and it
    // answers the { success, data: { items, count } } envelope with
    // { action, initiatedBy } rows.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          items: [
            {
              action: {
                id: "aa-1",
                actionType: "slack_send_dm",
                summary: "Slack DM to KR owner",
                status: "proposed",
                createdAt: new Date().toISOString(),
              },
              initiatedBy: null,
            },
          ],
          count: 1,
        },
      }),
    });

    act(() => MockEventSource.__lastInstance?.__emit("error", {}));

    // Wait a microtask for the orphan-fetch promise to resolve
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    const urlOf = (c: unknown[]) => (c[0] instanceof Request ? c[0].url : String(c[0]));
    const orphanUrl = fetchMock.mock.calls.map(urlOf).find((u) => u.includes("agent-actions"));
    expect(orphanUrl, "orphan fetch URL").toBeDefined();
    expect(orphanUrl).toContain("/api/workspaces/w/agent-actions?");
    expect(orphanUrl).toContain("conversationId=conv-1");
    expect(orphanUrl).toContain("status=proposed");

    expect(result.current.orphanedActions).toHaveLength(1);
    expect(result.current.orphanedActions[0].summary).toBe("Slack DM to KR owner");
  });

  it("D2 pre-checklist micro-state: hook exposes status='thinking' between startWorkflow and workflow_planned", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );
    expect(result.current.status).toBe("thinking");

    act(() =>
      MockEventSource.__lastInstance?.__emit("workflow_planned", {
        workflowId: "wf-1",
        goal: "min ten chars goal",
        steps: [
          { id: "step-1", label: "first label" },
          { id: "step-2", label: "second label" },
        ],
      }),
    );
    expect(result.current.status).toBe("streaming");
  });

  it("conversationId tracking: empty/undefined on first call → server-returned id is captured and reused for the token mint + exposed in state", async () => {
    // First turn: caller passes no conversationId; server creates one.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { messageId: "msg-A", conversationId: "conv-NEW" } }),
    });
    successfulTokenMint();

    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    expect(result.current.conversationId).toBeNull();

    await act(async () =>
      result.current.startWorkflow({
        message: "first turn",
        // intentionally no conversationId — caller has none yet
        workspaceId: "w",
        pageContext: {},
      }),
    );

    // State now carries the canonical id
    expect(result.current.conversationId).toBe("conv-NEW");

    // The test runtime wraps fetch(url, init) calls into `Request` objects
    // before they reach the mock, so inspect via Request#url + Request#json().
    const reqs = fetchMock.mock.calls
      .map((c) => c[0])
      .filter((x): x is Request => x instanceof Request);

    const tokenMintReq = reqs.find((r) => r.url.endsWith("/api/pulse/chat/stream/token"));
    expect(tokenMintReq, `urls seen: ${reqs.map((r) => r.url).join(" | ")}`).toBeDefined();
    const tokenBody = await tokenMintReq!.json();
    expect(tokenBody.conversationId).toBe("conv-NEW");
    expect(tokenBody.lastMessageId).toBe("msg-A");

    // Persist body must omit conversationId when caller had none (server creates)
    const persistReq = reqs.find((r) => r.url.endsWith("/api/pulse/chat"));
    expect(persistReq).toBeDefined();
    const persistBody = await persistReq!.json();
    expect(persistBody.expectsStream).toBe(true);
    expect("conversationId" in persistBody).toBe(false);
  });

  it("D4 prefers-reduced-motion detection: hook exposes boolean from matchMedia", () => {
    const matchMediaSpy = vi.fn().mockImplementation((q) => ({
      matches: q.includes("reduce"),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("matchMedia", matchMediaSpy);
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    expect(result.current.prefersReducedMotion).toBe(true);
  });

  it("resetConversation: sets conversationId and clears workflow state (status/workflow/finalText/error/proposedActions/toolEvents/orphans)", async () => {
    // Seed the hook with a fully-populated stream state via a successful turn.
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });

    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "conv-old",
        workspaceId: "w",
        pageContext: { page: "Plans", section: "OKR", pathname: "/plans" },
      }),
    );
    act(() => {
      MockEventSource.__lastInstance?.__emit("workflow_planned", {
        workflowId: "wf-1",
        goal: "Investigate drift",
        steps: [{ id: "step-1", label: "First step" }],
      });
    });
    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "all done",
        hitCap: false,
        messageId: "msg-done-1",
        citations: [],
      });
    });
    // F4: assistant_done → awaitingVerdict (not done yet — waiting for stream_complete)
    expect(result.current.status).toBe("awaitingVerdict");
    expect(result.current.finalText).toBe("all done");
    expect(result.current.pendingMessageId).toBe("msg-done-1");

    act(() => {
      MockEventSource.__lastInstance?.__emit("stream_complete", {});
    });
    expect(result.current.status).toBe("done");
    expect(result.current.workflow).not.toBeNull();
    expect(result.current.conversationId).toBe("conv-1");

    // Switch conversations — the page hands us the new active id.
    act(() => {
      result.current.resetConversation("conv-NEW");
    });

    expect(result.current.conversationId).toBe("conv-NEW");
    expect(result.current.status).toBe("idle");
    expect(result.current.workflow).toBeNull();
    expect(result.current.finalText).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.proposedActions).toEqual([]);
    expect(result.current.toolEvents).toEqual([]);
    expect(result.current.orphanedActions).toEqual([]);
  });

  // ─── backlog 26b: Initiatives/Roadmap refresh after a Pace-confirmed creation ────

  it("backlog 26b: tool_completed(create_initiative, ok:true) invalidates the Initiatives list and Roadmap queries", async () => {
    successfulPersist();
    successfulTokenMint();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "create an initiative for onboarding activation",
        conversationId: "c",
        workspaceId: "ws-42",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("tool_completed", {
        name: "create_initiative",
        toolUseId: "tu-1",
        ok: true,
        durationMs: 12,
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["/api/workspaces/ws-42/initiatives"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["/api/workspaces/ws-42/initiatives/roadmap-data"],
    });
  });

  it("backlog 26b: tool_completed(create_okr, ok:true) also invalidates Initiatives/Roadmap (create_okr can bundle initiatives)", async () => {
    successfulPersist();
    successfulTokenMint();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "create OKRs for Q3",
        conversationId: "c",
        workspaceId: "ws-42",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("tool_completed", {
        name: "create_okr",
        toolUseId: "tu-2",
        ok: true,
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["/api/workspaces/ws-42/initiatives"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["/api/workspaces/ws-42/initiatives/roadmap-data"],
    });
  });

  it("backlog 26b: a failed create_initiative (ok:false) does NOT invalidate, nothing was written", async () => {
    successfulPersist();
    successfulTokenMint();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "create an initiative",
        conversationId: "c",
        workspaceId: "ws-42",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("tool_completed", {
        name: "create_initiative",
        toolUseId: "tu-3",
        ok: false,
      });
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("backlog 26b: an unrelated tool_completed (e.g. update_okr_status) does NOT invalidate Initiatives/Roadmap", async () => {
    successfulPersist();
    successfulTokenMint();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "mark this KR as at risk",
        conversationId: "c",
        workspaceId: "ws-42",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("tool_completed", {
        name: "update_okr_status",
        toolUseId: "tu-4",
        ok: true,
      });
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  // ─── F3/F4 new state-machine tests ────────────────────────────────────────

  it("F4: assistant_done → awaitingVerdict (ES stays open); stream_complete → done", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "The answer is 42.",
        hitCap: false,
        messageId: "msg-real-1",
        citations: [],
      });
    });

    // Must be awaitingVerdict, NOT done — ES should still be open.
    expect(result.current.status).toBe("awaitingVerdict");
    expect(result.current.finalText).toBe("The answer is 42.");
    expect(result.current.pendingMessageId).toBe("msg-real-1");
    expect(MockEventSource.__lastInstance?.closed).toBe(false);

    act(() => {
      MockEventSource.__lastInstance?.__emit("stream_complete", {});
    });

    expect(result.current.status).toBe("done");
    expect(MockEventSource.__lastInstance?.closed).toBe(true);
  });

  it("F3: pendingMessageId and pendingCitations are exposed after assistant_done", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    const citations = [
      { ref: 1, row_id: "kr-abc", source: "key_results", external_url: null },
      { ref: 2, row_id: "init-xyz", source: "initiatives", external_url: null },
    ];

    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "KR [1] and initiative [2] are on track.",
        hitCap: false,
        messageId: "msg-cit-1",
        citations,
      });
    });

    expect(result.current.pendingMessageId).toBe("msg-cit-1");
    expect(result.current.pendingCitations).toHaveLength(2);
    expect(result.current.pendingCitations[0].row_id).toBe("kr-abc");
  });

  it("F4: verifier_verdict arrives between assistant_done and stream_complete — pendingVerdict populated", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "Response text",
        hitCap: false,
        messageId: "msg-v-1",
        citations: [],
      });
    });
    expect(result.current.status).toBe("awaitingVerdict");

    act(() => {
      MockEventSource.__lastInstance?.__emit("verifier_verdict", {
        messageId: "msg-v-1",
        verdict: { grounded: true, issues: [], confidence: 0.92 },
      });
    });

    expect(result.current.pendingVerdict).toEqual({
      grounded: true,
      issues: [],
      confidence: 0.92,
    });
    expect(result.current.status).toBe("awaitingVerdict"); // still waiting for stream_complete

    act(() => {
      MockEventSource.__lastInstance?.__emit("stream_complete", {});
    });
    expect(result.current.status).toBe("done");
  });

  it("F4: stale verifier_verdict with mismatched messageId is ignored", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "Response text",
        hitCap: false,
        messageId: "msg-real",
        citations: [],
      });
    });

    act(() => {
      // Wrong messageId — should be ignored
      MockEventSource.__lastInstance?.__emit("verifier_verdict", {
        messageId: "msg-stale",
        verdict: { grounded: false, issues: [{ type: "ungrounded_claim", claim: "x", reason: "y" }], confidence: 0.4 },
      });
    });

    expect(result.current.pendingVerdict).toBeNull(); // ignored
    expect(result.current.status).toBe("awaitingVerdict");
  });

  it("F4: clean EOF in awaitingVerdict (onerror with CLOSED, no named error event) → stream_complete, not error", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    // assistant_done arrives → awaitingVerdict
    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "Done",
        hitCap: false,
        messageId: "msg-eof",
        citations: [],
      });
    });
    expect(result.current.status).toBe("awaitingVerdict");

    // Flush the statusRef useEffect (simulate a render cycle)
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    // Transport-level close (no named SSE error) → onerror fires with CLOSED
    act(() => {
      const es = MockEventSource.__lastInstance;
      if (es) {
        es.close(); // simulate connection closed
        if (es.onerror) (es.onerror as () => void)();
      }
    });

    expect(result.current.status).toBe("done"); // clean EOF treated as stream_complete
    expect(result.current.error).toBeNull();
  });

  it("F4: named SSE error event (not clean EOF) still produces status=error even from awaitingVerdict", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "partial",
        hitCap: false,
        messageId: "msg-err",
        citations: [],
      });
    });
    expect(result.current.status).toBe("awaitingVerdict");

    // Named SSE error event (not a transport-level close) → error
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ agentActions: [] }),
    });

    act(() => {
      MockEventSource.__lastInstance?.__emit("error", {
        message: "Verifier timed out",
      });
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error?.message).toBe("Verifier timed out");
  });

  it("F4: pendingMessageId and pendingVerdict cleared on reset", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );

    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "done text",
        hitCap: false,
        messageId: "msg-reset-test",
        citations: [{ ref: 1, row_id: "kr-1", source: "key_results", external_url: null }],
      });
    });

    act(() => {
      MockEventSource.__lastInstance?.__emit("verifier_verdict", {
        messageId: "msg-reset-test",
        verdict: { grounded: true, issues: [], confidence: 0.88 },
      });
    });

    expect(result.current.pendingMessageId).toBe("msg-reset-test");
    expect(result.current.pendingCitations).toHaveLength(1);
    expect(result.current.pendingVerdict?.grounded).toBe(true);

    act(() => {
      result.current.reset();
    });

    expect(result.current.pendingMessageId).toBeNull();
    expect(result.current.pendingCitations).toEqual([]);
    expect(result.current.pendingVerdict).toBeNull();
    expect(result.current.status).toBe("idle");
  });

  it("resetConversation: null payload clears state and unsets conversationId (page deselects active conv)", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );
    expect(result.current.conversationId).toBe("conv-1");

    act(() => {
      result.current.resetConversation(null);
    });
    expect(result.current.conversationId).toBeNull();
    expect(result.current.status).toBe("idle");
  });

  // ─── F4 PR B: roomId, single in-flight turn, error stages ─────────────────

  it("F4 PR B: roomId is sent in the persist body", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({
        message: "hello room",
        workspaceId: "w",
        roomId: "room-1",
        pageContext: { page: "Strategy Room", section: "Room", pathname: "/strategy-rooms/room-1" },
      }),
    );
    const reqs = fetchMock.mock.calls.map((c) => c[0]).filter((x): x is Request => x instanceof Request);
    const persistReq = reqs.find((r) => r.url.endsWith("/api/pulse/chat"));
    const body = await persistReq!.json();
    expect(body.roomId).toBe("room-1");
  });

  it("F4 PR B: a mint 409 is tagged superseded", async () => {
    successfulPersist();
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ success: false, error: "conversation_diverged" }) });
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "x", workspaceId: "w", roomId: "room-1", pageContext: {} as any }),
    );
    expect(result.current.status).toBe("error");
    expect(result.current.error?.stage).toBe("superseded");
  });

  // ─── F2 (final review): the persist step's own failures are tagged "send" ──

  it("F2: a persist 500 is tagged stage 'send'", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "x", workspaceId: "w", pageContext: {} as any }),
    );
    expect(result.current.status).toBe("error");
    expect(result.current.error?.stage).toBe("send");
  });

  it("F2: a persist fetch that throws (network error) is tagged stage 'send'", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "x", workspaceId: "w", pageContext: {} as any }),
    );
    expect(result.current.status).toBe("error");
    expect(result.current.error?.stage).toBe("send");
  });

  it("F2: a persist 429 keeps stage 'budget'", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) });
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "x", workspaceId: "w", pageContext: {} as any }),
    );
    expect(result.current.status).toBe("error");
    expect(result.current.error?.stage).toBe("budget");
  });

  it("F4 PR B: the stage of a server SSE error is kept", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "x", workspaceId: "w", pageContext: {} as any }),
    );
    act(() => {
      MockEventSource.__lastInstance?.__emit("error", { message: "saved nothing", stage: "persist" });
    });
    expect(result.current.status).toBe("error");
    expect(result.current.error?.stage).toBe("persist");
  });

  it("F4 PR B: a second startWorkflow while a turn runs opens no second EventSource", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "first", workspaceId: "w", pageContext: {} as any }),
    );
    const first = MockEventSource.__lastInstance;
    await act(async () =>
      result.current.startWorkflow({ message: "second", workspaceId: "w", pageContext: {} as any }),
    );
    expect(MockEventSource.__lastInstance).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2); // persist + mint of the first turn only
  });

  it("F4 PR B: after stream_complete the next turn can start", async () => {
    successfulPersist();
    successfulTokenMint();
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "first", workspaceId: "w", pageContext: {} as any }),
    );
    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", { messageId: "a1", finalText: "ok" });
      MockEventSource.__lastInstance?.__emit("stream_complete", { messageId: "a1" });
    });
    const first = MockEventSource.__lastInstance;
    successfulPersist();
    successfulTokenMint();
    await act(async () =>
      result.current.startWorkflow({ message: "second", workspaceId: "w", pageContext: {} as any }),
    );
    expect(MockEventSource.__lastInstance).not.toBe(first);
  });

  it("F4 PR B: after an error the next turn can start", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    const { result } = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      result.current.startWorkflow({ message: "first", workspaceId: "w", pageContext: {} as any }),
    );
    expect(result.current.status).toBe("error");
    successfulPersist();
    successfulTokenMint();
    await act(async () =>
      result.current.startWorkflow({ message: "second", workspaceId: "w", pageContext: {} as any }),
    );
    expect(MockEventSource.__lastInstance).not.toBeNull();
  });
});

// H19 (docs/code-review-2026-07-07.md): browsers deliver a transport error to
// addEventListener("error") listeners too, not only to onerror. The named
// listener (meant for the server's `event: error`) claimed those, so the
// clean-EOF branch in onerror never ran and a reply that had already arrived
// was replaced by "Pace lost the connection".
describe("usePaceWorkflowStream — native EventSource errors (H19)", () => {
  const start = async () => {
    successfulPersist();
    successfulTokenMint();
    const hook = renderHook(() => usePaceWorkflowStream(), { wrapper: Wrapper });
    await act(async () =>
      hook.result.current.startWorkflow({
        message: "x",
        conversationId: "c",
        workspaceId: "w",
        pageContext: {},
      }),
    );
    return hook;
  };

  it("a transport error after assistant_done completes the turn with the delivered reply", async () => {
    const { result } = await start();
    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "Done",
        hitCap: false,
        messageId: "msg-1",
        citations: [],
      });
    });
    expect(result.current.status).toBe("awaitingVerdict");
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    // The server closed the stream; the browser is retrying (CONNECTING).
    act(() => {
      const es = MockEventSource.__lastInstance!;
      es.readyState = MockEventSource.CONNECTING;
      es.__emitTransportError();
    });

    expect(result.current.status).toBe("done");
    expect(result.current.finalText).toBe("Done");
    expect(result.current.error).toBeNull();
    expect(MockEventSource.__lastInstance?.closed).toBe(true);
  });

  it("control: a transport error before assistant_done is an error, reported once", async () => {
    const { result } = await start();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { items: [], count: 0 } }),
    });

    act(() => MockEventSource.__lastInstance?.__emitTransportError());
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    expect(result.current.status).toBe("error");
    const urlOf = (c: unknown[]) => (c[0] instanceof Request ? c[0].url : String(c[0]));
    expect(fetchMock.mock.calls.map(urlOf).filter((u) => u.includes("agent-actions"))).toHaveLength(1);
  });

  it("control: the server's own `event: error` after assistant_done is still an error", async () => {
    const { result } = await start();
    act(() => {
      MockEventSource.__lastInstance?.__emit("assistant_done", {
        finalText: "partial",
        hitCap: false,
        messageId: "msg-2",
        citations: [],
      });
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { items: [], count: 0 } }),
    });

    act(() => MockEventSource.__lastInstance?.__emit("error", { message: "Verifier timed out" }));

    expect(result.current.status).toBe("error");
    expect(result.current.error?.message).toBe("Verifier timed out");
  });
});
