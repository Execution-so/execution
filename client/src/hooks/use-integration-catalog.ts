import { useState, useCallback, useRef } from "react";
import { useQuery, useMutation, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest } from "@/lib/queryClient";
import type {
  CatalogListResponse,
  CatalogQuery,
  CatalogEntryWire,
} from "@shared/integration-catalog";
import { statusIsConnectable } from "@shared/integration-catalog";
import { isNativeKind, useCatalogApps } from "@/lib/native-kinds";
import { openUpgrade } from "@/edition";
import { integrationsCopy } from "@/lib/copy";

function catalogQs(query: CatalogQuery, connectedOnly?: boolean): string {
  const p = new URLSearchParams();
  if (query.search) p.set("search", query.search);
  if (query.category) p.set("category", query.category);
  if (query.status) p.set("status", query.status);
  if (query.keys && query.keys.length) p.set("keys", query.keys.join(","));
  if (query.limit != null) p.set("limit", String(query.limit));
  if (query.offset != null) p.set("offset", String(query.offset));
  if (query.connectable) p.set("connectable", "true");
  if (connectedOnly) p.set("connectedOnly", "true");
  const s = p.toString();
  return s ? `?${s}` : "";
}

interface UseIntegrationCatalogOptions {
  connectedOnly?: boolean;
  /**
   * React Query refetchInterval. Accepts a number (ms), false/undefined to
   * disable, or the callback form `(query) => number | false` for data-driven
   * polling. Used by CapabilityRevealPanel to stop polling once deriveState
   * leaves "learning" OR the 40 s timeout fires.
   */
  refetchInterval?: UseQueryOptions<CatalogListResponse>["refetchInterval"];
}

/** Paginated catalog query for the Browse tab. Disabled when workspaceId is null. */
export function useIntegrationCatalog(
  workspaceId: string | null,
  query: CatalogQuery = {},
  options: UseIntegrationCatalogOptions = {},
) {
  const { connectedOnly, refetchInterval } = options;
  const qs = catalogQs(query, connectedOnly);
  return useQuery<CatalogListResponse>({
    queryKey: ["integration-catalog", workspaceId, qs, connectedOnly ?? false],
    enabled: Boolean(workspaceId),
    staleTime: 5 * 60 * 1000,
    refetchInterval: refetchInterval ?? false,
    queryFn: async () => {
      // apiRequest throws on non-2xx (via throwIfResNotOk), so no manual check needed.
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/integrations/catalog${qs}`,
      );
      const json = await res.json();
      return json.data as CatalogListResponse;
    },
  });
}

/** POST /composio/connect → { redirectUrl, attemptId }. */
export function useComposioConnect(workspaceId: string) {
  return useMutation({
    mutationFn: async (catalogKey: string) => {
      // apiRequest throws on non-2xx, so json.success is always true here.
      const res = await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/integrations/composio/connect`,
        { catalogKey },
      );
      const json = await res.json();
      // `alreadyConnected` is the server self-heal path: it reconciled an orphaned/
      // duplicate Composio account (active on Composio, missing our DB row) - no OAuth needed.
      return json.data as { redirectUrl?: string; attemptId?: string; alreadyConnected?: boolean };
    },
  });
}

/**
 * Polls the read-only connection-status endpoint until the integration is
 * connected or the attempt budget is exhausted.
 *
 * @returns The final status payload (connected + optional connectedAccountId).
 */
export async function pollComposioStatus(
  workspaceId: string,
  catalogKey: string,
  attemptId: string,
  {
    attempts = 30,
    intervalMs = 2000,
    signal,
  }: { attempts?: number; intervalMs?: number; signal?: AbortSignal } = {},
): Promise<{ connected: boolean; connectedAccountId?: string }> {
  for (let i = 0; i < attempts; i++) {
    // Stop the loop early once connectComposio aborts (popup closed) so we don't
    // issue the remaining ~60s of status polls. Checked between iterations: any
    // request already in flight completes and its result is discarded (it's a
    // read-only GET - harmless), the loop just stops issuing new ones.
    if (signal?.aborted) return { connected: false };
    const res = await apiRequest(
      "GET",
      `/api/workspaces/${workspaceId}/integrations/composio/connection-status?catalogKey=${encodeURIComponent(catalogKey)}&attemptId=${encodeURIComponent(attemptId)}`,
    );
    const json = await res.json();
    if (json?.data?.connected) {
      return {
        connected: true,
        connectedAccountId: json.data.connectedAccountId as string | undefined,
      };
    }
    // Abortable sleep: a mid-poll abort (user clicked Cancel) resolves this
    // immediately so the next loop iteration sees `signal.aborted` and returns
    // within ~ms instead of waiting out the full intervalMs. Both paths detach
    // the abort listener so it doesn't accumulate across iterations.
    await new Promise<void>((resolve) => {
      if (signal?.aborted) { resolve(); return; }
      const onAbort = () => { clearTimeout(t); resolve(); };
      const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, intervalMs);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  return { connected: false };
}

/**
 * POST /composio/connection-finalize - persists the integration row server-side.
 *
 * @returns true when the server confirms the connection is active.
 */
export async function finalizeComposioConnection(
  workspaceId: string,
  catalogKey: string,
  attemptId: string,
  connectedAccountId: string,
): Promise<boolean> {
  const res = await apiRequest(
    "POST",
    `/api/workspaces/${workspaceId}/integrations/composio/connection-finalize`,
    { catalogKey, attemptId, connectedAccountId },
  );
  const json = await res.json();
  return Boolean(json?.data?.connected);
}

// ─── useConnectFlow ────────────────────────────────────────────────────────────

// Linear left the native kinds on 2026-09-16 where Composio exists: its signal recipe and
// Pace tools run on Composio, and a native reconnect over a Composio row left prod with a
// dead account id. See isNativeKind.
const POPUP_TIMEOUT_MS = 120_000;
const CLOSE_POLL_MS = 250;

export type ConnectOutcome = "connected" | "cancelled" | "needs-redirect";
export interface ConnectResult { outcome: ConnectOutcome; redirectUrl?: string }

/**
 * Shared connect orchestration (IntegrationsCatalog + OnboardingConnect). Routes by kind:
 *  - native (jira/clickup/slack): POST /:type/connect → popup → settle on
 *    postMessage / close-poll / 120s timeout.
 *  - github: GET /api/workspaces/:id/github/install-url → return needs-redirect (caller full-page-redirects).
 *  - composio (default): existing connect→poll→finalize.
 */
export function useConnectFlow(workspaceId: string) {
  const qc = useQueryClient();
  // connectingKey scopes the disabled state to the ONE clicked card, so a slow or
  // stuck connect never locks the whole grid. `isConnecting` stays as a derived
  // global boolean for back-compat with any consumer that wants "anything in flight".
  const [connectingKey, setConnectingKey] = useState<string | null>(null);
  const composioConnect = useComposioConnect(workspaceId);
  const catalogApps = useCatalogApps();

  const invalidate = useCallback(() => {
    qc.invalidateQueries({ queryKey: ["integration-catalog", workspaceId] });
  }, [qc, workspaceId]);

  const connectNative = useCallback(
    (entry: CatalogEntryWire, signal?: AbortSignal) =>
      new Promise<ConnectResult>((resolve) => {
        const type = entry.catalogKey;
        let settled = false;
        let interval: ReturnType<typeof setInterval> | null = null;
        let timeout: ReturnType<typeof setTimeout> | null = null;
        let popup: Window | null = null;

        const cleanup = () => {
          window.removeEventListener("message", onMessage);
          signal?.removeEventListener("abort", onAbort);
          if (interval) clearInterval(interval);
          if (timeout) clearTimeout(timeout);
          popup?.close(); // tear down the OAuth window on cancel/timeout (matches composio)
        };
        const settle = (result: ConnectResult) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(result);
        };
        function onMessage(e: MessageEvent) {
          if (e.data?.type === "integration-connected") {
            invalidate();
            settle({ outcome: "connected" });
          }
        }
        // Cancel (Cancel button) → settle cancelled immediately.
        function onAbort() { settle({ outcome: "cancelled" }); }
        // Listener BEFORE window.open (success is race-safe - callback posts before self-close).
        window.addEventListener("message", onMessage);
        if (signal?.aborted) { settle({ outcome: "cancelled" }); return; }
        signal?.addEventListener("abort", onAbort);

        apiRequest("POST", `/api/workspaces/${workspaceId}/integrations/${type}/connect`, {})
          .then((res) => res.json())
          .then((json) => {
            if (settled) return; // aborted during the POST - don't open a popup
            const authUrl = json?.data?.authUrl as string | undefined;
            if (!authUrl) { settle({ outcome: "cancelled" }); return; }
            popup = window.open(authUrl, `connect-${type}`, "width=600,height=700");
            if (!popup) {
              toast.info("Please allow popups for this site, then try connecting again.");
              settle({ outcome: "cancelled" });
              return;
            }
            interval = setInterval(() => {
              if (popup?.closed) settle({ outcome: "cancelled" }); // close without success = cancel/denial
            }, CLOSE_POLL_MS);
            timeout = setTimeout(() => settle({ outcome: "cancelled" }), POPUP_TIMEOUT_MS);
          })
          .catch((err: unknown) => {
            // apiRequest throws Error(`${status}: ${message}`) where message is body.error
            // (queryClient.ts:throwIfResNotOk parses the JSON body). Parse the leading status
            // so a tier 403 shows clean limit copy, not the raw error string.
            const raw = err instanceof Error ? err.message : "Connection failed";
            const m = /^(\d{3}):\s*([\s\S]*)$/.exec(raw);
            const status = m ? Number(m[1]) : 0;
            const errMsg = m ? m[2] : raw;
            if (status === 403 && /plan/i.test(errMsg)) {
              // requireConnector's 403 (tier-guard.ts), for a catalog read that
              // predates a tier change: connect() stops a locked entry first.
              toast.error(`${entry.displayName} is not part of this workspace's plan.`);
            } else {
              // 409 already-connected (and other errors): surface the message; invalidate so a
              // stale card flips to connected.
              toast.error(errMsg || raw);
            }
            invalidate();
            settle({ outcome: "cancelled" });
          });
      }),
    [workspaceId, invalidate],
  );

  const connectGithub = useCallback(async (): Promise<ConnectResult> => {
    // GitHub router is mounted at /api/workspaces/:id/github (server/routes.ts:201),
    // NOT under /integrations. install-url returns { url } (github-app.ts:100-115).
    // returnTo bounces the install callback back to where the catalog is mounted:
    // /onboarding during onboarding, else /integrations. Both are the server's
    // allowlist (github-app.ts ALLOWED_RETURN_TO); off-list falls back to /integrations.
    const returnTo = window.location.pathname.startsWith("/onboarding") ? "/onboarding" : "/integrations";
    let res: Response;
    try {
      res = await apiRequest("GET", `/api/workspaces/${workspaceId}/github/install-url?returnTo=${returnTo}`);
    } catch (err) {
      // 503: the server has no GitHub App to install. Say so, not "failed".
      if (err instanceof Error && err.message.startsWith("503:")) {
        toast.error(integrationsCopy.githubApp.notOnServer);
        return { outcome: "cancelled" };
      }
      throw err;
    }
    const json = await res.json();
    const url = json?.data?.url as string | undefined;
    if (!url) return { outcome: "cancelled" };
    return { outcome: "needs-redirect", redirectUrl: url };
  }, [workspaceId]);

  const connectComposio = useCallback(
    async (entry: CatalogEntryWire, signal?: AbortSignal): Promise<ConnectResult> => {
      const catalogKey = entry.catalogKey;
      let popup: Window | null = null;
      try {
        const data = await composioConnect.mutateAsync(catalogKey);
        // Self-heal: server reconciled an orphaned/duplicate Composio account
        // (active on Composio, missing our DB row) - already connected, no OAuth.
        if (data.alreadyConnected) {
          toast.success(`${entry.displayName} connected`);
          invalidate();
          return { outcome: "connected" };
        }
        const { redirectUrl, attemptId } = data;
        if (!redirectUrl || !attemptId) {
          toast.error(`Connection to ${entry.displayName} didn't start - try again`);
          return { outcome: "cancelled" };
        }
        popup = window.open(redirectUrl, "composio-connect", "width=520,height=720");
        if (!popup) {
          // Popup blocked → the hosted OAuth flow can't run. Don't poll for ~60s;
          // bail immediately so the card re-enables (matches the native path).
          toast.info("Please allow popups for this site, then try connecting again.");
          return { outcome: "cancelled" };
        }
        // Poll the status endpoint to completion as the SINGLE source of truth.
        // We deliberately do NOT watch popup.closed: the OAuth provider's page
        // (e.g. Google) sends COOP: same-origin, which severs our handle to the
        // popup so popup.closed reads `true` while it's still open - a false
        // "closed" that used to abort the poll after one iteration and skip
        // finalize, so a successful connection never landed in our DB (prod bug,
        // Google Drive, 2026-06-18). Success is detected within ~2s of the user
        // finishing OAuth. Since popup.closed is unusable, the user's fast escape
        // from a genuine cancel is the Cancel button (signal.abort below) - a
        // walk-away with no Cancel still falls back to the poll-budget timeout.
        const { connected, connectedAccountId } = await pollComposioStatus(workspaceId, catalogKey, attemptId, { signal });
        // Explicit cancel (Cancel button) - bail silently. A cancel is intentional,
        // so no "didn't complete" error toast; the finally closes the popup.
        if (signal?.aborted) return { outcome: "cancelled" };
        if (connected && connectedAccountId) {
          const ok = await finalizeComposioConnection(workspaceId, catalogKey, attemptId, connectedAccountId);
          if (ok) {
            toast.success(`${entry.displayName} connected`);
            invalidate();
            return { outcome: "connected" };
          }
          toast.error(`Couldn't finalize the ${entry.displayName} connection`);
          return { outcome: "cancelled" };
        }
        toast.error(`Connection to ${entry.displayName} didn't complete - try again`);
        return { outcome: "cancelled" };
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : "Connection failed");
        return { outcome: "cancelled" };
      } finally {
        popup?.close();
      }
    },
    [workspaceId, composioConnect, invalidate],
  );

  // Holds the AbortController for the in-flight connect so cancelConnect() can
  // abort it. The COOP fix (PR 159) means we can't auto-detect a closed popup,
  // so an explicit Cancel is the user's only fast escape from a stuck connect.
  const abortRef = useRef<AbortController | null>(null);

  const connect = useCallback(
    async (entry: CatalogEntryWire): Promise<ConnectResult> => {
      if (!statusIsConnectable(entry.status)) return { outcome: "cancelled" };
      // The workspace's plan does not connect this tool: the server would
      // answer 403. Cloud opens the upgrade prompt; an edition with nothing to
      // sell says so.
      if (entry.lockedBy) {
        if (openUpgrade) openUpgrade(entry.lockedBy);
        else toast.info(`${entry.displayName} is not part of this workspace's plan.`);
        return { outcome: "cancelled" };
      }
      setConnectingKey(entry.catalogKey);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        if (entry.catalogKey === "github") return await connectGithub();
        if (isNativeKind(entry.catalogKey, catalogApps)) return await connectNative(entry, controller.signal);
        return await connectComposio(entry, controller.signal);
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setConnectingKey(null);
      }
    },
    [connectGithub, connectNative, connectComposio, catalogApps],
  );

  // Abort the in-flight connect (Cancel button while "Connecting…"). No-op when
  // nothing is in flight.
  const cancelConnect = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return { connect, cancelConnect, isConnecting: connectingKey !== null, connectingKey };
}
