import { isCloud } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { toast } from "sonner";
import { useConnectFlow } from "./use-integration-catalog";

// The flow reads the workspace's plan (useCatalogApps). A test sets a feature
// to false to stand on a plan without it; unset means the plan has it.
const plan = vi.hoisted(() => ({ features: {} as Record<string, boolean> }));
vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({ currentWorkspace: { id: "ws-1", features: plan.features } }),
}));
// A spy where the edition has an upgrade prompt; null stays null (the free edition).
const openUpgrade = vi.hoisted(() => vi.fn());
vi.mock("@/edition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/edition")>();
  return { ...actual, openUpgrade: actual.openUpgrade ? openUpgrade : null };
});

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

const NATIVE_ENTRY = { catalogKey: "jira", displayName: "Jira", status: "supported_now" } as any;
// Linear left the native list on 2026-09-16: its signal recipe and Pace tools are Composio.
const LINEAR_ENTRY = { catalogKey: "linear", displayName: "Linear", status: "supported_now" } as any;
const COMPOSIO_ENTRY = { catalogKey: "notion", displayName: "Notion", status: "supported_now" } as any;
const GITHUB_ENTRY = { catalogKey: "github", displayName: "GitHub", status: "supported_now" } as any;

function makeFakePopup() {
  return { closed: false, close: vi.fn(), focus: vi.fn() } as unknown as Window & { closed: boolean };
}

// Use real timers for tests that rely on fetch/MSW async resolution, then
// advance fake timers only when needed. The global beforeEach sets fake timers
// but individual tests that need real fetch resolution call vi.useRealTimers() first.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"] });
  plan.features = {};
  openUpgrade.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("useConnectFlow - routing", () => {
  it.runIf(isCloud)("linear connects through Composio, not the native popup", async () => {
    vi.useRealTimers();
    let nativeHit = false;
    let composioBody: any = null;
    server.use(
      http.post("/api/workspaces/ws-1/integrations/linear/connect", () => { nativeHit = true; return HttpResponse.json({ success: true, data: { authUrl: "x", state: "s" } }); }),
      http.post("/api/workspaces/ws-1/integrations/composio/connect", async ({ request }) => {
        composioBody = await request.json();
        return HttpResponse.json({ success: true, data: { alreadyConnected: true } });
      }),
    );
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    await act(async () => { await result.current.connect(LINEAR_ENTRY); });
    expect(nativeHit).toBe(false);
    expect(composioBody).toEqual({ catalogKey: "linear" });
  });

  // protects=Linear connects on every tier: a plan without the app catalog takes the native route, as the free edition does;
  // fails_when=Linear on Cloud Free or Team is sent to the catalog's connect, which that plan is refused.
  it("linear connects natively on a plan without the app catalog", async () => {
    vi.useRealTimers();
    plan.features = { composioApps: false };
    let nativeHit = false;
    let composioHit = false;
    server.use(
      http.post("/api/workspaces/ws-1/integrations/linear/connect", () => { nativeHit = true; return HttpResponse.json({ success: true, data: {} }); }),
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () => { composioHit = true; return HttpResponse.json({ success: true, data: { alreadyConnected: true } }); }),
    );
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    await act(async () => { await result.current.connect(LINEAR_ENTRY); });
    expect(nativeHit).toBe(true);
    expect(composioHit).toBe(false);
  });

  // protects=a tool the plan does not connect never reaches the server: Cloud opens the upgrade prompt for it, the free edition says so;
  // fails_when=a locked tile starts a connect the server refuses, or the prompt opens for the wrong feature.
  it("stops a tool the plan does not connect before any request", async () => {
    vi.useRealTimers();
    const toastInfo = vi.spyOn(toast, "info");
    let hit = false;
    server.use(
      http.post("/api/workspaces/ws-1/integrations/slack/connect", () => { hit = true; return HttpResponse.json({ success: true, data: {} }); }),
    );
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => {
      outcome = await result.current.connect({ catalogKey: "slack", displayName: "Slack", status: "supported_now", lockedBy: "slackBot" } as any);
    });
    expect(outcome.outcome).toBe("cancelled");
    expect(hit).toBe(false);
    expect(result.current.connectingKey).toBeNull();
    if (isCloud) {
      expect(openUpgrade).toHaveBeenCalledWith("slackBot");
      expect(toastInfo).not.toHaveBeenCalled();
    } else {
      expect(toastInfo).toHaveBeenCalledWith("Slack is not part of this workspace's plan.");
    }
  });
});

describe("useConnectFlow — native popup", () => {
  it("resolves connected on the integration-connected postMessage", async () => {
    // Use real timers so MSW fetch resolves normally
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/jira/connect", () =>
        HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira", state: "s" } }),
      ),
    );
    const popup = makeFakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);

    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(NATIVE_ENTRY).then((r) => (outcome = r)); });
    // Wait for the apiRequest to complete and open to be called
    await waitFor(() => expect(window.open).toHaveBeenCalled());
    // listener registered before open: dispatch success
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: "integration-connected", integration: "jira" } })); });
    await waitFor(() => expect(outcome?.outcome).toBe("connected"));
  });

  it("settles cancelled when the popup closes without a success message", async () => {
    // Use real timers so MSW fetch resolves normally; use short poll (250ms) then real wait
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/jira/connect", () =>
        HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira", state: "s" } }),
      ),
    );
    const popup = makeFakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(NATIVE_ENTRY).then((r) => (outcome = r)); });
    // Wait for popup to be opened
    await waitFor(() => expect(window.open).toHaveBeenCalled());
    // Simulate popup closing
    (popup as any).closed = true;
    // Wait for the 250ms poll to fire and settle
    await waitFor(() => expect(outcome?.outcome).toBe("cancelled"), { timeout: 1000 });
  });

  it("settles cancelled at the 120s safety timeout if nothing else happens", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/jira/connect", () =>
        HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira", state: "s" } }),
      ),
    );
    const fakePopup = makeFakePopup();
    vi.spyOn(window, "open").mockReturnValue(fakePopup);

    // Spy on setTimeout to capture the 120s timeout so we can fire it manually.
    let safetyCallback: (() => void) | null = null;
    const origSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn: any, ms?: number, ...args: any[]) => {
      if (ms === 120_000) {
        safetyCallback = fn;
        return origSetTimeout(fn, 120_000, ...args); // keep a real handle but capture fn
      }
      return origSetTimeout(fn, ms, ...args);
    });

    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(NATIVE_ENTRY).then((r) => (outcome = r)); });
    // Wait for popup to open (fetch completed, interval + timeout registered)
    await waitFor(() => expect(window.open).toHaveBeenCalled());
    // Fire the safety timeout directly
    expect(safetyCallback).not.toBeNull();
    act(() => { safetyCallback!(); });
    await waitFor(() => expect(outcome?.outcome).toBe("cancelled"));
  });

  it("popup blocked → toast.info, stays connectable (no throw)", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/jira/connect", () =>
        HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira", state: "s" } }),
      ),
    );
    vi.spyOn(window, "open").mockReturnValue(null); // blocked
    const toastInfo = vi.spyOn(toast, "info");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(NATIVE_ENTRY).then((r) => (outcome = r)); });
    // With no popup, settle cancelled immediately after toast.info (no throw, stays connectable)
    await waitFor(() => expect(outcome?.outcome).toBe("cancelled"), { timeout: 2000 });
    expect(toastInfo).toHaveBeenCalledWith(expect.stringContaining("popups"));
  });

  // The catalog read can predate a tier change, so the server's refusal still needs clean copy.
  it("tier 403 → clean plan toast, settles cancelled (M15)", async () => {
    vi.useRealTimers();
    const toastError = vi.spyOn(toast, "error");
    server.use(
      http.post("/api/workspaces/ws-1/integrations/jira/connect", () =>
        HttpResponse.json(
          { error: "Feature not available on your plan", feature: "slackBot", currentTier: "free", upgradeUrl: "/settings?section=billing" },
          { status: 403 },
        ),
      ),
    );
    const openSpy = vi.spyOn(window, "open");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(NATIVE_ENTRY); });
    expect(outcome.outcome).toBe("cancelled");
    expect(openSpy).not.toHaveBeenCalled(); // never opened a popup — failed at /connect
    // Clean copy — NOT the raw "403: {…}" message.
    expect(toastError).toHaveBeenCalledWith("Jira is not part of this workspace's plan.");
    expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining("403:"));
  });

  // fails_when=the GitHub tile on a server with no GitHub App throws a raw
  // "503: ..." instead of saying who can create one
  it("GitHub on a server with no GitHub App says so, settles cancelled", async () => {
    vi.useRealTimers();
    const toastError = vi.spyOn(toast, "error");
    server.use(
      http.get("/api/workspaces/ws-1/github/install-url", () =>
        HttpResponse.json({ success: false, error: "GitHub App is not configured on this server" }, { status: 503 }),
      ),
    );
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(GITHUB_ENTRY); });
    expect(outcome.outcome).toBe("cancelled");
    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/^This server has no GitHub App yet\. An owner or admin/));
  });
});

describe("useConnectFlow — composio", () => {
  it("connect → poll → finalize resolves connected: popup opens the redirect URL, finalize carries the attempt + account id, success toasts and invalidates the catalog", async () => {
    vi.useRealTimers();
    let finalizeBody: unknown = null;
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () =>
        HttpResponse.json({ success: true, data: { connected: true, connectedAccountId: "acc-1" } }),
      ),
      http.post("/api/workspaces/ws-1/integrations/composio/connection-finalize", async ({ request }) => {
        finalizeBody = await request.json();
        return HttpResponse.json({ success: true, data: { connected: true } });
      }),
    );
    const openSpy = vi.spyOn(window, "open").mockReturnValue(makeFakePopup());
    const toastSuccess = vi.spyOn(toast, "success");
    const invalidateSpy = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(COMPOSIO_ENTRY); });
    expect(outcome?.outcome).toBe("connected");
    // Initiate returns a redirect URL and the popup opens it.
    expect(openSpy).toHaveBeenCalledWith("https://composio.example", "composio-connect", expect.any(String));
    // The poll sees the connection and finalize carries the attempt id + account id it found.
    expect(finalizeBody).toEqual({ catalogKey: "notion", attemptId: "a1", connectedAccountId: "acc-1" });
    // Finalize success toasts and invalidates the catalog query.
    expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining("Notion connected"));
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["integration-catalog", "ws-1"] }));
  });

  it("finalize 403 surfaces the server message, tile stays unconnected", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () =>
        HttpResponse.json({ success: true, data: { connected: true, connectedAccountId: "acc-1" } }),
      ),
      http.post("/api/workspaces/ws-1/integrations/composio/connection-finalize", () =>
        HttpResponse.json({ error: "Could not verify the connection" }, { status: 403 }),
      ),
    );
    vi.spyOn(window, "open").mockReturnValue(makeFakePopup());
    const toastError = vi.spyOn(toast, "error");
    const toastSuccess = vi.spyOn(toast, "success");
    const invalidateSpy = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(COMPOSIO_ENTRY); });
    expect(outcome?.outcome).toBe("cancelled");
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("Could not verify the connection"));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("finalize 502 surfaces the server message, tile stays unconnected", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () =>
        HttpResponse.json({ success: true, data: { connected: true, connectedAccountId: "acc-1" } }),
      ),
      http.post("/api/workspaces/ws-1/integrations/composio/connection-finalize", () =>
        HttpResponse.json({ error: "Composio is unreachable" }, { status: 502 }),
      ),
    );
    vi.spyOn(window, "open").mockReturnValue(makeFakePopup());
    const toastError = vi.spyOn(toast, "error");
    const toastSuccess = vi.spyOn(toast, "success");
    const invalidateSpy = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(COMPOSIO_ENTRY); });
    expect(outcome?.outcome).toBe("cancelled");
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("Composio is unreachable"));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("still finalizes when popup.closed reads true (COOP-severed handle, not a real close)", async () => {
    // Regression (prod, Google Drive, 2026-06-18): Google's OAuth page sends
    // COOP: same-origin, severing our popup handle so popup.closed reads `true`
    // while it's still open. The old close-watcher aborted the poll on that false
    // signal and skipped finalize, so a successful connection never landed in our
    // DB. The status poll must now win regardless of popup.closed.
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () =>
        HttpResponse.json({ success: true, data: { connected: true, connectedAccountId: "acc-1" } }),
      ),
      http.post("/api/workspaces/ws-1/integrations/composio/connection-finalize", () =>
        HttpResponse.json({ success: true, data: { connected: true } }),
      ),
    );
    const popup = makeFakePopup();
    (popup as any).closed = true; // COOP severs the handle → reads closed even while open
    vi.spyOn(window, "open").mockReturnValue(popup);
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(COMPOSIO_ENTRY); });
    expect(outcome?.outcome).toBe("connected");
  });

  it("self-heal: server returns alreadyConnected → connected without opening a popup", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { alreadyConnected: true } }),
      ),
    );
    const openSpy = vi.spyOn(window, "open");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(COMPOSIO_ENTRY); });
    expect(outcome?.outcome).toBe("connected");
    expect(openSpy).not.toHaveBeenCalled(); // reconciled server-side, no OAuth
  });

  it("popup blocked → toast.info, settles cancelled immediately (no long poll)", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () =>
        HttpResponse.json({ success: true, data: { connected: false } }),
      ),
    );
    vi.spyOn(window, "open").mockReturnValue(null); // blocked
    const toastInfo = vi.spyOn(toast, "info");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(COMPOSIO_ENTRY).then((r) => (outcome = r)); });
    await waitFor(() => expect(outcome?.outcome).toBe("cancelled"), { timeout: 2000 });
    expect(toastInfo).toHaveBeenCalledWith(expect.stringContaining("popups"));
  });

  it("cancelConnect aborts the in-flight poll → cancelled, no 'didn't complete' toast", async () => {
    // The user closed the OAuth popup and clicks Cancel. Because the Composio path
    // deliberately does NOT watch popup.closed (COOP false-positives), the ONLY way
    // out is an explicit abort — which must resolve fast and stay silent (a cancel
    // is intentional, not a failure worth a red toast).
    vi.useRealTimers();
    let statusCalls = 0;
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () => {
        statusCalls++;
        return HttpResponse.json({ success: true, data: { connected: false } });
      }),
    );
    const popup = makeFakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    const toastError = vi.spyOn(toast, "error");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(COMPOSIO_ENTRY).then((r) => (outcome = r)); });
    // Poll has started (popup open + ≥1 status check) — the user is now "stuck".
    await waitFor(() => expect(statusCalls).toBeGreaterThan(0));
    // Click Cancel → abort.
    act(() => { result.current.cancelConnect(); });
    // Resolves cancelled FAST — not after the 60s poll budget.
    await waitFor(() => expect(outcome?.outcome).toBe("cancelled"), { timeout: 1500 });
    expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining("didn't complete"));
    expect(popup.close).toHaveBeenCalled(); // popup torn down on cancel
    expect(result.current.connectingKey).toBeNull(); // button re-enabled after cancel
  });

  it("cancelConnect settles a native (popup) connect as cancelled too", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/jira/connect", () =>
        HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira", state: "s" } }),
      ),
    );
    const popup = makeFakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    act(() => { result.current.connect(NATIVE_ENTRY).then((r) => (outcome = r)); });
    await waitFor(() => expect(window.open).toHaveBeenCalled());
    act(() => { result.current.cancelConnect(); });
    await waitFor(() => expect(outcome?.outcome).toBe("cancelled"), { timeout: 1000 });
    expect(popup.close).toHaveBeenCalled(); // popup torn down on cancel (matches composio)
  });

  it("exposes connectingKey = the in-flight entry key, cleared to null after", async () => {
    vi.useRealTimers();
    server.use(
      http.post("/api/workspaces/ws-1/integrations/composio/connect", () =>
        HttpResponse.json({ success: true, data: { redirectUrl: "https://composio.example", attemptId: "a1" } }),
      ),
      http.get("/api/workspaces/ws-1/integrations/composio/connection-status", () =>
        HttpResponse.json({ success: true, data: { connected: true, connectedAccountId: "acc-1" } }),
      ),
      http.post("/api/workspaces/ws-1/integrations/composio/connection-finalize", () =>
        HttpResponse.json({ success: true, data: { connected: true } }),
      ),
    );
    vi.spyOn(window, "open").mockReturnValue(makeFakePopup());
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    expect(result.current.connectingKey).toBeNull();
    let p: Promise<any>;
    act(() => { p = result.current.connect(COMPOSIO_ENTRY); });
    await waitFor(() => expect(result.current.connectingKey).toBe("notion"));
    await act(async () => { await p; });
    expect(result.current.connectingKey).toBeNull();
  });
});

describe("useConnectFlow — github", () => {
  it("returns needs-redirect with the install URL (no popup)", async () => {
    vi.useRealTimers();
    server.use(
      http.get("/api/workspaces/ws-1/github/install-url", () =>
        HttpResponse.json({ success: true, data: { url: "https://github.com/apps/x/installations/new?state=abc" } }),
      ),
    );
    const openSpy = vi.spyOn(window, "open");
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    let outcome: any;
    await act(async () => { outcome = await result.current.connect(GITHUB_ENTRY); });
    expect(outcome.outcome).toBe("needs-redirect");
    expect(outcome.redirectUrl).toContain("installations/new");
    expect(openSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["/integrations", "/integrations"],
    ["/onboarding", "/onboarding"],
  ])("requests returnTo=%s when mounted on %s", async (path, expected) => {
    vi.useRealTimers();
    window.history.pushState({}, "", path);
    let requested: string | null = null;
    server.use(
      http.get("/api/workspaces/ws-1/github/install-url", ({ request }) => {
        requested = new URL(request.url).searchParams.get("returnTo");
        return HttpResponse.json({ success: true, data: { url: "https://github.com/apps/x/installations/new?state=abc" } });
      }),
    );
    const { result } = renderHook(() => useConnectFlow("ws-1"), { wrapper });
    await act(async () => { await result.current.connect(GITHUB_ENTRY); });
    expect(requested).toBe(expected);
  });
});
