/**
 * T13 — appendAssistantMessage new behaviour.
 *
 * Verifies:
 * 1. When a real messageId is provided (streaming path), the message is
 *    appended with that id — NOT a temp-id.
 * 2. When no messageId is provided (legacy sendMessage path), a stable
 *    temp-id is still generated.
 * 3. citations and verdict are threaded through to the message object.
 * 4. attachVerdict finds the message by id and patches in the verdict.
 *
 * These are unit tests against the callback functions only — no full hook
 * mount needed (which would require AuthProvider + QueryClient + wouter
 * Router wiring). We extract the functions via renderHook with all
 * network dependencies mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { PaceChatMessage } from "./use-pace-chat";

// ─── Dependency mocks (same pattern as use-pace-workflow-stream.test.ts) ─────

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const invalidateQueries = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries }),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u-1", fullName: "Test User" },
    currentWorkspace: { id: "ws-1", name: "Test Workspace" },
  }),
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/plans", vi.fn()],
  useSearch: () => "",
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

vi.mock("@/hooks/use-predictions", () => ({}));

// Stub fetch so loadHistory and sendMessage don't throw
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => {
  fetchMock.mockReset();
  // loadHistory always returns empty
  fetchMock.mockResolvedValue({
    ok: false,
    status: 404,
    json: async () => ({}),
  });
});

// ─── Import after mocks ───────────────────────────────────────────────────────

import { usePaceChat } from "./use-pace-chat";

// ─── Tests ────────────────────────────────────────────────────────────────────

// fails_when=loadHistory reads the messages off the bare body instead of the { success, data } envelope.
describe("loadHistory", () => {
  it("shows the stored messages from inside the response envelope", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          conversationId: "c1",
          messages: [{ id: "m1", role: "user", content: "Stored hello", createdAt: "2026-01-01T00:00:00Z" }],
          hasMore: false,
          nextCursor: null,
        },
      }),
    });
    const { result } = renderHook(() => usePaceChat());
    await act(async () => {
      await result.current.loadHistory("c1");
    });
    expect(result.current.messages.map((m) => m.content)).toEqual(["Stored hello"]);
  });
});

// The chat header read "0 messages" and "New conversation" above a reply,
// because the conversation list was only fetched before the first message (prod, 2026-11-28).
describe("appendAssistantMessage refreshes the conversation list", () => {
  it("asks for the workspace's conversation list again after a reply lands", () => {
    invalidateQueries.mockClear();
    const { result } = renderHook(() => usePaceChat());
    act(() => {
      result.current.appendAssistantMessage("Hello from Pace", { messageId: "m-1" });
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["pace-conversations", "ws-1"] });
  });
});

describe("appendAssistantMessage — F3 messageId discipline", () => {
  it("uses the provided messageId instead of a temp-id when called with opts.messageId", () => {
    const { result } = renderHook(() => usePaceChat());
    let returnedId: string = "";

    act(() => {
      returnedId = result.current.appendAssistantMessage("Hello from Pace", {
        messageId: "msg-server-123",
      });
    });

    expect(returnedId).toBe("msg-server-123");

    const appended = result.current.messages.find((m) => m.id === "msg-server-123");
    expect(appended).toBeDefined();
    expect(appended?.content).toBe("Hello from Pace");
    expect(appended?.role).toBe("assistant");
  });

  it("falls back to a temp-id when no messageId is provided (legacy path)", () => {
    const { result } = renderHook(() => usePaceChat());
    let returnedId: string = "";

    act(() => {
      returnedId = result.current.appendAssistantMessage("Legacy reply");
    });

    // Should start with "optimistic-assistant-" (not a real UUID)
    expect(returnedId).toMatch(/^optimistic-assistant-/);
    const appended = result.current.messages.find((m) => m.id === returnedId);
    expect(appended).toBeDefined();
  });

  it("attaches citations and verdict when provided via opts", () => {
    const { result } = renderHook(() => usePaceChat());
    const citations = [
      { ref: 1, row_id: "kr-abc", source: "key_results" as const, external_url: null },
    ];
    const verdict = { grounded: true, issues: [], confidence: 0.95 };

    act(() => {
      result.current.appendAssistantMessage("KR [1] is on track.", {
        messageId: "msg-cit-1",
        citations,
        verdict,
      });
    });

    const msg = result.current.messages.find(
      (m): m is PaceChatMessage => m.id === "msg-cit-1",
    );
    expect(msg).toBeDefined();
    expect(msg?.citations).toHaveLength(1);
    expect(msg?.citations?.[0].row_id).toBe("kr-abc");
    expect(msg?.verdict?.grounded).toBe(true);
    expect(msg?.verdict?.confidence).toBe(0.95);
  });

  it("verdict defaults to null when not provided", () => {
    const { result } = renderHook(() => usePaceChat());

    act(() => {
      result.current.appendAssistantMessage("No verdict here", {
        messageId: "msg-no-verdict",
      });
    });

    const msg = result.current.messages.find((m) => m.id === "msg-no-verdict");
    expect(msg?.verdict).toBeNull();
  });
});

describe("attachVerdict — F4 post-hoc verdict attachment", () => {
  it("patches verdict onto an already-appended message by id", () => {
    const { result } = renderHook(() => usePaceChat());
    const verdict = {
      grounded: false,
      issues: [{ type: "ungrounded_claim" as const, claim: "x", reason: "y" }],
      confidence: 0.4,
    };

    act(() => {
      result.current.appendAssistantMessage("Response", { messageId: "msg-patch-1" });
    });

    // Verify no verdict yet
    expect(
      result.current.messages.find((m) => m.id === "msg-patch-1")?.verdict,
    ).toBeNull();

    act(() => {
      result.current.attachVerdict("msg-patch-1", verdict);
    });

    const patched = result.current.messages.find((m) => m.id === "msg-patch-1");
    expect(patched?.verdict?.grounded).toBe(false);
    expect(patched?.verdict?.issues).toHaveLength(1);
  });

  it("does not modify other messages when patching a specific id", () => {
    const { result } = renderHook(() => usePaceChat());

    act(() => {
      result.current.appendAssistantMessage("Msg A", { messageId: "msg-a" });
      result.current.appendAssistantMessage("Msg B", { messageId: "msg-b" });
    });

    act(() => {
      result.current.attachVerdict("msg-a", {
        grounded: true,
        issues: [],
        confidence: 0.9,
      });
    });

    const msgB = result.current.messages.find((m) => m.id === "msg-b");
    expect(msgB?.verdict).toBeNull();
    expect(msgB?.content).toBe("Msg B"); // untouched
  });
});

describe("appendAssistantMessage — proposedActions mapping", () => {
  it("maps streamed proposedActions onto the committed message; drops thin ones", () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const { result } = renderHook(() => usePaceChat());
    act(() => {
      result.current.appendAssistantMessage("done", {
        proposedActions: [
          { agentActionId: "aa_1", summary: "s", kind: "notion_create_notion_page", actionType: "composio_execute", actionPayload: { catalogKey: "notion" }, expiresAt: future },
          { agentActionId: "aa_thin", summary: "s2", kind: "x" }, // thin → dropped
        ],
      });
    });
    const last = result.current.messages[result.current.messages.length - 1];
    expect(last.proposedActions).toHaveLength(1);
    expect(last.proposedActions![0]).toMatchObject({ id: "aa_1", actionType: "composio_execute", status: "pending" });
  });

  it("sets proposedActions to undefined when none are provided (reads unaffected)", () => {
    const { result } = renderHook(() => usePaceChat());
    act(() => { result.current.appendAssistantMessage("just text", {}); });
    const last = result.current.messages[result.current.messages.length - 1];
    expect(last.proposedActions).toBeUndefined();
  });
});
