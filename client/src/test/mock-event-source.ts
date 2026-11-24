/**
 * In-test EventSource mock for jsdom. Tests can grab the most-recently-created
 * instance via `__lastInstance` to drive events.
 */
type Listener = (ev: MessageEvent | Event) => void;

interface MockEventSourceState {
  url: string;
  readyState: number;
  listeners: Map<string, Set<Listener>>;
  onopen: Listener | null;
  onerror: Listener | null;
  onmessage: Listener | null;
  closed: boolean;
}

class MockEventSource implements MockEventSourceState {
  static __lastInstance: MockEventSource | null = null;
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;

  url: string;
  readyState = MockEventSource.CONNECTING;
  listeners = new Map<string, Set<Listener>>();
  onopen: Listener | null = null;
  onerror: Listener | null = null;
  onmessage: Listener | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.__lastInstance = this;
    queueMicrotask(() => {
      this.readyState = MockEventSource.OPEN;
      if (this.onopen) this.onopen(new Event("open"));
    });
  }

  addEventListener(name: string, fn: Listener) {
    let set = this.listeners.get(name);
    if (!set) { set = new Set(); this.listeners.set(name, set); }
    set.add(fn);
  }

  removeEventListener(name: string, fn: Listener) {
    this.listeners.get(name)?.delete(fn);
  }

  close() {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }

  /** Test API: simulate a server-emitted named event. */
  __emit(name: string, data: unknown) {
    if (this.closed) return;
    const ev = new MessageEvent(name, { data: JSON.stringify(data) });
    if (name === "message" && this.onmessage) this.onmessage(ev);
    this.listeners.get(name)?.forEach((fn) => fn(ev));
    // Real browsers fire both addEventListener("error") AND onerror for the
    // same event. Mirror that here so tests reflect production behavior.
    if (name === "error" && this.onerror) this.onerror(ev);
  }

  /** Test API: fire ONLY onerror with a plain Event. NOT what browsers do (see
   * __emitTransportError); kept because older hook tests were written against
   * this shape. Prefer __emitTransportError for new tests. */
  __emitError() {
    if (this.closed) return;
    const ev = new Event("error");
    if (this.onerror) this.onerror(ev);
  }

  /** Test API: simulate a transport-level error the way browsers dispatch it:
   * a plain Event (no `data`) named "error", delivered to BOTH
   * addEventListener("error") listeners AND onerror. readyState is left as
   * the test set it (CONNECTING while the browser retries, CLOSED after a
   * fatal response). */
  __emitTransportError() {
    if (this.closed) return;
    const ev = new Event("error");
    this.listeners.get("error")?.forEach((fn) => fn(ev));
    if (this.onerror) this.onerror(ev);
  }
}

export { MockEventSource };
