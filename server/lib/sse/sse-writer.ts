import type { Response } from "express";

export interface SseWriter {
  send(event: string, data: unknown): void;
  heartbeat(): void;
  close(): void;
  isClosed(): boolean;
}

const HEARTBEAT_INTERVAL_MS = 15_000;

// 2026-05-17 Pace Bucket 2 v1 follow-up: defeat proxy + compression buffering
// that was dropping characters mid-word on long assistant_done payloads.
// Express's compression middleware augments res with a `flush()` method when
// active in the chain; calling it after every write forces immediate dispatch
// through the compressor instead of waiting for its internal buffer to fill.
// No-op when not behind compression (the typing-safe optional chain handles
// both cases). See sse-writer.test.ts for behavioural contract.
function flushIfAvailable(res: Response): void {
  (res as Response & { flush?: () => void }).flush?.();
}

export function openSseStream(res: Response): SseWriter {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  // Belt + suspenders to the X-Accel-Buffering hint: explicitly opt out of
  // ANY transport-level compression for this response. Some proxies (Railway
  // Nginx is one) will still gzip a text/event-stream unless told otherwise,
  // and gzip output is not character-aligned to the input — partial gunzip
  // at the client drops bytes silently. Documented Railway gotcha.
  res.setHeader("Content-Encoding", "identity");
  res.flushHeaders();

  let closed = false;

  const heartbeatTimer = setInterval(() => {
    if (closed) return;
    try {
      res.write(": heartbeat\n\n");
      flushIfAvailable(res);
    } catch {
      // Socket likely died between our `closed` check and the write. Mark
      // closed so subsequent ticks skip and the timer can stop on next loop.
      closed = true;
      clearInterval(heartbeatTimer);
    }
  }, HEARTBEAT_INTERVAL_MS);

  // If the socket dies (client tab close, network drop, intermediate proxy
  // timeout) before the route handler explicitly calls writer.close(), the
  // heartbeat timer will keep firing res.write on a dead response. Wire the
  // socket-close event so we mark closed eagerly and stop the timer.
  const onSocketClose = () => {
    if (!closed) {
      closed = true;
      clearInterval(heartbeatTimer);
    }
  };
  res.on("close", onSocketClose);

  return {
    send(event, data) {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      flushIfAvailable(res);
    },
    heartbeat() {
      if (closed) return;
      res.write(": heartbeat\n\n");
      flushIfAvailable(res);
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeatTimer);
      res.removeListener("close", onSocketClose);
      res.end();
    },
    isClosed() {
      return closed;
    },
  };
}
