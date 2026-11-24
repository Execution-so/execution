import type { ProbeResult, ProbeContext } from "./types";

export interface LinearProbeData {
  teams: Array<{ id: string; name: string; key: string }>;
  organization: { id: string; name: string } | null;
}

/**
 * Read-only probe against Linear's GraphQL endpoint. Lifts the existing
 * Linear branch in `fetchIntegrationMetadata` (server/routes/integrations.ts)
 * into a pure typed function for the R7 refresh-explore job.
 *
 * Returns `authExpired:true` on 401/403 (token revoked, workspace removed),
 * `retryable:true` on 5xx or network errors. Pure: no DB, no logging.
 */
export async function probeLinear(
  ctx: ProbeContext,
): Promise<ProbeResult<LinearProbeData>> {
  const accessToken = ctx.credentials?.access_token;
  if (!accessToken) {
    return {
      ok: false,
      authExpired: true,
      retryable: false,
      reason: "no access_token",
    };
  }

  try {
    const res = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `{ teams { nodes { id name key } } organization { id name } }`,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        authExpired: res.status === 401 || res.status === 403,
        retryable: res.status >= 500,
        reason: `HTTP ${res.status}`,
      };
    }
    const body = (await res.json()) as any;
    return {
      ok: true,
      data: {
        teams: body.data?.teams?.nodes ?? [],
        organization: body.data?.organization ?? null,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      authExpired: false,
      retryable: true,
      reason: err?.message ?? "network error",
    };
  }
}
