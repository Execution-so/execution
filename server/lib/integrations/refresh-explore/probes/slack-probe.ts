import type { ProbeResult, ProbeContext } from "./types";

export interface SlackProbeData {
  channels: Array<{ id: string; name: string }>;
}

/**
 * Read-only probe against Slack's conversations.list. Lifts the Slack branch
 * of `fetchIntegrationMetadata`.
 *
 * Slack has a TWO-TIER error model:
 *   1. HTTP status (rarely non-200 — only on real infrastructure issues).
 *   2. Response body `{ok:false, error:"..."}` — this is how Slack reports
 *      auth, scope, and rate-limit problems, returned WITH HTTP 200.
 *
 * Trusting `res.ok` alone (as the existing OAuth-callback branch used to do
 * before the body-error guard was added) silently persists channels:[] and
 * leaves Pace unable to resolve channel names. The probe surfaces body.ok=false
 * as `authExpired:true` since the most common cause is token revocation /
 * scope removal — both of which require re-auth.
 */
export async function probeSlack(
  ctx: ProbeContext,
): Promise<ProbeResult<SlackProbeData>> {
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
    const res = await fetch(
      "https://slack.com/api/conversations.list?types=public_channel&limit=100&exclude_archived=true",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) {
      return {
        ok: false,
        authExpired: res.status === 401 || res.status === 403,
        retryable: res.status >= 500,
        reason: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as any;
    if (!data.ok) {
      return {
        ok: false,
        authExpired: true,
        retryable: false,
        reason: data.error ?? "slack body ok=false",
      };
    }
    return {
      ok: true,
      data: {
        channels: ((data.channels || []) as any[]).map((c: any) => ({
          id: c.id,
          name: c.name,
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
