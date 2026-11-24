/**
 * Typed envelope for refresh-explore probe results (R7).
 *
 * Each per-provider probe (`probeLinear`, `probeJira`, …) issues one (or two,
 * for Jira) read-only HTTP call against the provider's API to confirm that
 * the credentials still work and to surface the lightweight metadata the
 * orchestrator (T10) needs to refresh `integrations.metadata`.
 *
 * Failure modes are split so the orchestrator can make routing decisions
 * without re-parsing reason strings:
 *
 *   - `authExpired: true`  → integration transitions to status='disconnected'.
 *   - `retryable:  true`   → schedule a next-day retry; transient (5xx/network).
 *
 * The two flags are not mutually exclusive in principle, but in practice an
 * auth-expired result is never retryable (re-auth required) and a 5xx is
 * never an auth issue.
 */
export type ProbeResult<TData = Record<string, unknown>> =
  | { ok: true; data: TData }
  | { ok: false; authExpired: boolean; retryable: boolean; reason: string };

/**
 * Inputs passed by the orchestrator to a probe. `credentials` carries the
 * decrypted OAuth token bag (same shape as `integrations.credentials` after
 * decrypt). GitHub probes use `installationId` instead of `credentials`,
 * since the GitHub App auth path mints installation tokens on demand.
 */
export interface ProbeContext {
  workspaceId: string;
  credentials?: Record<string, any>;
  installationId?: string;
}
