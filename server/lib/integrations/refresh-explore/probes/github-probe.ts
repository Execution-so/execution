import type { ProbeResult, ProbeContext } from "./types";
import { listInstallationRepos } from "../../github-app/client";

export interface GitHubProbeData {
  repos: Array<{
    id: number;
    fullName: string;
    defaultBranch: string | null;
  }>;
}

/**
 * Read-only probe against GitHub. Unlike the OAuth-based providers, GitHub
 * uses GitHub App installation auth — the orchestrator passes
 * `installationId` (not an access token) and `listInstallationRepos`
 * mints an installation token on demand via the Octokit auth strategy.
 *
 * Errors from Octokit carry a `.status` HTTP code; 401/403 map to
 * authExpired (installation revoked, app uninstalled), 5xx / undefined-status
 * map to retryable (network or GitHub outage).
 */
export async function probeGitHub(
  ctx: ProbeContext,
): Promise<ProbeResult<GitHubProbeData>> {
  if (!ctx.installationId) {
    return {
      ok: false,
      authExpired: true,
      retryable: false,
      reason: "no installationId",
    };
  }
  try {
    const repos = await listInstallationRepos(ctx.installationId);
    return {
      ok: true,
      data: {
        repos: (repos as any[]).map((r: any) => ({
          id: r.id,
          fullName: r.full_name,
          defaultBranch: r.default_branch ?? null,
        })),
      },
    };
  } catch (err: any) {
    const status = err?.status ?? err?.response?.status;
    return {
      ok: false,
      authExpired: status === 401 || status === 403,
      retryable: status === undefined || status >= 500,
      reason: err?.message ?? "github api error",
    };
  }
}
