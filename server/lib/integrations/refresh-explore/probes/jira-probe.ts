import type { ProbeResult, ProbeContext } from "./types";

export interface JiraProbeData {
  cloudId: string;
  cloudName: string | null;
  projects: Array<{ id: string; key: string; name: string }>;
}

/**
 * Read-only probe against Jira. Two sequential calls:
 *   1. GET /oauth/token/accessible-resources → resolve the cloudId
 *   2. GET /ex/jira/{cloudId}/rest/api/3/project/search → list projects
 *
 * Both must succeed for `ok:true`. Either failing returns a typed envelope:
 * 401/403 on either call → authExpired:true. 5xx on either call → retryable:true.
 *
 * Lifted from the Jira branch of `fetchIntegrationMetadata`; that function
 * silently returns {} on either failure, which is the existing OAuth-callback
 * behaviour. The probe surfaces the distinction explicitly so the orchestrator
 * can mark the integration disconnected vs. schedule a retry.
 */
export async function probeJira(
  ctx: ProbeContext,
): Promise<ProbeResult<JiraProbeData>> {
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
    const cloudRes = await fetch(
      "https://api.atlassian.com/oauth/token/accessible-resources",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!cloudRes.ok) {
      return {
        ok: false,
        authExpired: cloudRes.status === 401 || cloudRes.status === 403,
        retryable: cloudRes.status >= 500,
        reason: `accessible-resources HTTP ${cloudRes.status}`,
      };
    }
    const clouds = (await cloudRes.json()) as any[];
    const cloudId: string | undefined = clouds?.[0]?.id;
    const cloudName: string | null = clouds?.[0]?.name ?? null;
    if (!cloudId) {
      // No clouds returned (workspace revoked all sites): treat as auth-expired,
      // since the token is no longer useful for any Jira workspace.
      return {
        ok: false,
        authExpired: true,
        retryable: false,
        reason: "no accessible jira cloud",
      };
    }

    const projRes = await fetch(
      `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/project/search?maxResults=50`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!projRes.ok) {
      return {
        ok: false,
        authExpired: projRes.status === 401 || projRes.status === 403,
        retryable: projRes.status >= 500,
        reason: `project/search HTTP ${projRes.status}`,
      };
    }
    const projData = (await projRes.json()) as any;
    return {
      ok: true,
      data: {
        cloudId,
        cloudName,
        projects: ((projData.values || []) as any[]).map((p: any) => ({
          id: p.id,
          key: p.key,
          name: p.name,
        })),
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
