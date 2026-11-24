import "@testing-library/jest-dom/vitest";
import { afterAll, afterEach, beforeAll } from "vitest";
import { cleanup } from "@testing-library/react";
import { server } from "./msw-server";
import { MockEventSource } from "./mock-event-source";

// jsdom doesn't ship ResizeObserver. cmdk + several Radix primitives use it.
if (typeof globalThis.ResizeObserver === "undefined") {
  class StubResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).ResizeObserver = StubResizeObserver;
}

// jsdom Element.prototype doesn't implement scrollIntoView. Radix Select
// calls it on the highlighted option as the portal mounts. Stub it.
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function () {};
}

// jsdom HTMLElement pointer-capture methods are missing — Radix Select
// touches them on the trigger. Stub no-ops.
if (typeof HTMLElement !== "undefined") {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const proto = HTMLElement.prototype as any;
  if (!proto.hasPointerCapture) proto.hasPointerCapture = () => false;
  if (!proto.setPointerCapture) proto.setPointerCapture = () => {};
  if (!proto.releasePointerCapture) proto.releasePointerCapture = () => {};
}

// jsdom doesn't provide EventSource; install our test mock.
(globalThis as any).EventSource = MockEventSource;

beforeAll(() => server.listen({ onUnhandledRequest: "warn" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
