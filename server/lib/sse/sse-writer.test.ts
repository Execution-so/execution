import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Response } from "express";
import { openSseStream } from "./sse-writer";

function makeMockRes(): Response & { writes: string[]; ended: boolean; headers: Record<string, string>; flushHeadersCalled: boolean; flushCalls: number } {
  const res: any = {
    writes: [],
    ended: false,
    headers: {},
    flushHeadersCalled: false,
    flushCalls: 0,
    setHeader(k: string, v: string) {
      res.headers[k] = v;
    },
    flushHeaders() {
      res.flushHeadersCalled = true;
    },
    write(chunk: string) {
      res.writes.push(chunk);
    },
    end() {
      res.ended = true;
    },
    // Express compression middleware augments res with a `flush()` method when
    // active. The SSE writer probes for it after each write to force immediate
    // dispatch through the compressor buffer (otherwise long writes get held
    // until the buffer fills — observed as character drops in prod).
    flush() {
      res.flushCalls += 1;
    },
    // Minimal event-listener stubs so openSseStream's res.on("close", ...) call
    // doesn't throw. Existing tests don't exercise the listener behaviour; new
    // tests override these with tracking stubs inline.
    on(_name: string, _fn: Function) { return res; },
    removeListener(_name: string, _fn: Function) { return res; },
  };
  return res;
}

describe("openSseStream", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sets SSE response headers", () => {
    const res = makeMockRes();
    openSseStream(res);
    expect(res.headers["Content-Type"]).toBe("text/event-stream");
    expect(res.headers["Cache-Control"]).toBe("no-cache");
    expect(res.headers["Connection"]).toBe("keep-alive");
    expect(res.headers["X-Accel-Buffering"]).toBe("no");
    expect(res.flushHeadersCalled).toBe(true);
  });

  it("send() writes a valid SSE frame", () => {
    const res = makeMockRes();
    const writer = openSseStream(res);
    writer.send("thinking", { delta: "Hello world" });
    expect(res.writes[0]).toBe(`event: thinking\ndata: ${JSON.stringify({ delta: "Hello world" })}\n\n`);
  });

  it("heartbeat() writes an SSE comment line", () => {
    const res = makeMockRes();
    const writer = openSseStream(res);
    writer.heartbeat();
    expect(res.writes[0]).toBe(": heartbeat\n\n");
  });

  it("auto-emits heartbeat every 15 seconds", () => {
    const res = makeMockRes();
    openSseStream(res);
    vi.advanceTimersByTime(14_999);
    expect(res.writes.length).toBe(0);
    vi.advanceTimersByTime(1);
    expect(res.writes).toContain(": heartbeat\n\n");
    vi.advanceTimersByTime(15_000);
    expect(res.writes.filter((w) => w === ": heartbeat\n\n").length).toBe(2);
  });

  it("close() ends the response and stops heartbeats", () => {
    const res = makeMockRes();
    const writer = openSseStream(res);
    writer.close();
    expect(res.ended).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(res.writes.filter((w) => w === ": heartbeat\n\n").length).toBe(0);
  });

  it("calling send() after close() is a no-op (defensive)", () => {
    const res = makeMockRes();
    const writer = openSseStream(res);
    writer.close();
    writer.send("thinking", { delta: "ignored" });
    expect(res.writes.length).toBe(0);
  });

  it("close() removes the socket-close listener", () => {
    const res = makeMockRes();
    // Override on/removeListener to track listener registrations
    const listeners: Record<string, Function[]> = {};
    res.on = (name: string, fn: Function) => {
      (listeners[name] ||= []).push(fn);
      return res as any;
    };
    res.removeListener = (name: string, fn: Function) => {
      listeners[name] = (listeners[name] || []).filter((f) => f !== fn);
      return res as any;
    };
    const writer = openSseStream(res);
    expect(listeners.close?.length).toBe(1);
    writer.close();
    expect(listeners.close?.length).toBe(0);
  });

  it("auto-closes when socket fires 'close' event (no explicit writer.close())", () => {
    const res = makeMockRes();
    const listeners: Record<string, Function[]> = {};
    res.on = (name: string, fn: Function) => {
      (listeners[name] ||= []).push(fn);
      return res as any;
    };
    res.removeListener = (name: string, fn: Function) => {
      listeners[name] = (listeners[name] || []).filter((f) => f !== fn);
      return res as any;
    };
    openSseStream(res);
    // Simulate the socket dying
    listeners.close?.forEach((fn) => fn());
    // Now advance the heartbeat timer — should NOT fire
    vi.advanceTimersByTime(60_000);
    expect(res.writes.filter((w) => w === ": heartbeat\n\n").length).toBe(0);
  });

  // 2026-05-17: SSE text corruption fix. Two layers of defense against
  // proxy/compression-middleware buffering that was dropping characters mid-
  // word on long assistant_done payloads (e.g. "Thd be" instead of "This
  // would be"). Root cause: tool-loop.ts uses non-streaming messages.create,
  // so the full finalText arrives in one batch and gets written via a single
  // res.write — when a compression middleware OR Railway's Nginx proxy
  // buffers, the write doesn't reach the wire until flush.
  it("sets Content-Encoding: identity to opt out of proxy gzip on SSE", () => {
    const res = makeMockRes();
    openSseStream(res);
    expect(res.headers["Content-Encoding"]).toBe("identity");
  });

  it("send() flushes the response after writing (defeats compression buffering)", () => {
    const res = makeMockRes();
    const writer = openSseStream(res);
    expect(res.flushCalls).toBe(0);
    writer.send("thinking", { delta: "Hello world" });
    expect(res.flushCalls).toBe(1);
  });

  it("heartbeat() flushes after writing", () => {
    const res = makeMockRes();
    const writer = openSseStream(res);
    writer.heartbeat();
    expect(res.flushCalls).toBe(1);
  });

  it("auto-heartbeat flushes after writing", () => {
    const res = makeMockRes();
    openSseStream(res);
    vi.advanceTimersByTime(15_000);
    expect(res.flushCalls).toBe(1);
  });

  it("flush() probe is safe when res has no flush method (no compression in chain)", () => {
    const res = makeMockRes();
    // Simulate a response WITHOUT the express-compression flush method —
    // standard for endpoints not behind compression middleware.
    delete (res as any).flush;
    const writer = openSseStream(res);
    expect(() => writer.send("thinking", { delta: "ok" })).not.toThrow();
  });
});
