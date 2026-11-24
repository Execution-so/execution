import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { MockEventSource } from "../test/mock-event-source";
import { useOnboardingGenerationStream } from "./use-onboarding-generation-stream";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

function setupTokenHandler() {
  server.use(
    http.post("/api/pulse/generate-okrs/stream/token", () =>
      HttpResponse.json({ success: true, data: { streamToken: "tok-1", expiresIn: 60 } }),
    ),
  );
}

describe("useOnboardingGenerationStream", () => {
  it("transitions idle → connecting → thinking → complete on happy path", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({
        conversationId: "conv-1", workspaceId: "ws-1", enabled: true,
      }),
    );
    expect(result.current.status).toBe("connecting");

    await waitFor(() => {
      expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN);
    });
    // fails_when=the token is read off the bare body instead of the { success, data } envelope
    expect(MockEventSource.__lastInstance?.url).toContain("token=tok-1");

    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    expect(result.current.status).toBe("thinking");

    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "First paragraph.\n\n" }));
    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "Second paragraph still streaming" }));
    expect(result.current.thinkingLines).toEqual(["First paragraph."]);
    expect(result.current.currentLine).toBe("Second paragraph still streaming");

    act(() => MockEventSource.__lastInstance?.__emit("complete", {
      draft: { planId: "p1", planName: "12-Month Strategy", focusArea: "Growth", insight: "", objectives: [], initiatives: [], timePeriodStart: "", timePeriodEnd: "", createdAt: "" },
      isFallback: false,
    }));
    expect(result.current.status).toBe("complete");
    expect(result.current.draft?.planId).toBe("p1");
    expect(result.current.thinkingLines).toContain("Second paragraph still streaming");
    expect(result.current.currentLine).toBe("");
  });

  it("flushes paragraphs on \\n\\n boundary including multi-boundary deltas", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "A.\n\nB.\n\nC partial" }));
    expect(result.current.thinkingLines).toEqual(["A.", "B."]);
    expect(result.current.currentLine).toBe("C partial");
  });

  it("appends 'Drafting your strategy…' synthetic line on drafting event", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "Done thinking.\n\n" }));
    act(() => MockEventSource.__lastInstance?.__emit("drafting", {}));
    expect(result.current.status).toBe("drafting");
    expect(result.current.thinkingLines).toContain("Drafting your strategy…");
  });

  it("transitions to error and closes EventSource on error event", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("error", { code: "rate_limited", message: "x" }));
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("rate_limited");
    expect(MockEventSource.__lastInstance?.closed).toBe(true);
  });

  it("transitions to error on transport-level (onerror) failure after connect", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emitError());
    expect(result.current.status).toBe("error");
  });

  it("falls into error status when the token mint is refused", async () => {
    server.use(
      http.post("/api/pulse/generate-okrs/stream/token", () =>
        HttpResponse.json({ success: false, error: "Forbidden" }, { status: 403 }),
      ),
    );
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("Forbidden");
    // No stream opened, so the server sent no code: a transport error.
    expect(result.current.errorIsTransport).toBe(true);
  });

  it("reports an error the server sent on the open stream as the server's, not a transport error", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emit("error", { code: "ai_not_configured", message: "No AI key is configured" }));
    expect(result.current.error).toBe("ai_not_configured");
    expect(result.current.errorIsTransport).toBe(false);
  });

  it("aborts EventSource on unmount", async () => {
    setupTokenHandler();
    const { unmount } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    const inst = MockEventSource.__lastInstance!;
    unmount();
    expect(inst.closed).toBe(true);
  });

  it("does nothing when enabled=false", () => {
    const before = MockEventSource.__lastInstance;
    renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: false }),
    );
    expect(MockEventSource.__lastInstance).toBe(before);
  });

  it("retry() callback re-mints token and reopens EventSource", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emitError());
    expect(result.current.status).toBe("error");
    const previousInstance = MockEventSource.__lastInstance;
    act(() => result.current.retry());
    await waitFor(() => expect(MockEventSource.__lastInstance).not.toBe(previousInstance));
    expect(result.current.status).toBe("connecting");
  });

  it("does not crash on malformed thinking event payload", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("thinking", {}));
    expect(result.current.currentLine).toBe("");
    expect(result.current.status).toBe("thinking");
  });

  it("classifies error correctly even when both addEventListener AND onerror fire (real browser dual-dispatch)", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    // Server-emitted error event with payload — both handlers fire in real browsers.
    // addEventListener fires first (sets isTransport=false, code=persist_failed),
    // then onerror fires (parses same data → isTransport=false, code=persist_failed).
    // Both invocations agree on classification: isTransport=false, code=persist_failed.
    act(() => MockEventSource.__lastInstance?.__emit("error", { code: "persist_failed", message: "x" }));
    expect(result.current.error).toBe("persist_failed");
    expect(result.current.errorIsTransport).toBe(false);
  });

  it("transport-only error (onerror only, no data) is classified as isTransport=true", async () => {
    setupTokenHandler();
    const { result } = renderHook(() =>
      useOnboardingGenerationStream({ conversationId: "c", workspaceId: "w", enabled: true }),
    );
    await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN));
    // __emitError simulates a browser-synthesized transport error: only the onerror
    // property handler fires (no named SSE "error" event). The handler is called with
    // isTransportHint=true and no parseable data, so errorIsTransport stays true.
    act(() => MockEventSource.__lastInstance?.__emitError());
    expect(result.current.errorIsTransport).toBe(true);
    expect(result.current.error).toBe("transport_error");
  });
});
