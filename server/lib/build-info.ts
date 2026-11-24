/**
 * Build identity for /api/health, so a deploy can be confirmed from outside
 * Railway's dashboard — curl the health endpoint and compare `commit` against
 * the SHA on main and you know whether it shipped. Without this a docs-only or
 * otherwise byte-identical deploy is externally invisible.
 *
 * Railway injects the RAILWAY_GIT_* / RAILWAY_DEPLOYMENT_ID vars into every
 * deploy triggered from a connected repo, so nothing is baked in at build
 * time. Off Railway (local dev, CI, tests) they're absent and the fields read
 * null; BUILD_COMMIT_SHA overrides for any host that isn't Railway.
 *
 * Deliberately excludes RAILWAY_GIT_COMMIT_MESSAGE and RAILWAY_GIT_AUTHOR —
 * the repo is private and the endpoint is public.
 */
export interface BuildInfo {
  commit: string | null;
  shortCommit: string | null;
  branch: string | null;
  deploymentId: string | null;
  environment: string | null;
}

/** Process boot time — on Railway this is effectively when the deploy went live. */
export const startedAt = new Date().toISOString();

function value(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function readBuildInfo(env: NodeJS.ProcessEnv = process.env): BuildInfo {
  const commit = value(env.BUILD_COMMIT_SHA) ?? value(env.RAILWAY_GIT_COMMIT_SHA);
  return {
    commit,
    shortCommit: commit ? commit.slice(0, 8) : null,
    branch: value(env.RAILWAY_GIT_BRANCH),
    deploymentId: value(env.RAILWAY_DEPLOYMENT_ID),
    environment: value(env.RAILWAY_ENVIRONMENT_NAME),
  };
}
