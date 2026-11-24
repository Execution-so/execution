import type { ProbeResult, ProbeContext } from "./types";

export interface ClickUpProbeData {
  teams: Array<{
    id: string;
    name: string;
    spaces: Array<{ id: string; name: string }>;
  }>;
}

/**
 * Read-only probe against ClickUp's v2 API. Lifts the ClickUp branch of
 * `fetchIntegrationMetadata`. Single call to GET /api/v2/team.
 */
export async function probeClickUp(
  ctx: ProbeContext,
): Promise<ProbeResult<ClickUpProbeData>> {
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
    const res = await fetch("https://api.clickup.com/api/v2/team", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return {
        ok: false,
        authExpired: res.status === 401 || res.status === 403,
        retryable: res.status >= 500,
        reason: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as any;
    return {
      ok: true,
      data: {
        teams: ((data.teams || []) as any[]).map((t: any) => ({
          id: t.id,
          name: t.name,
          spaces: ((t.spaces || []) as any[]).map((s: any) => ({
            id: s.id,
            name: s.name,
          })),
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
