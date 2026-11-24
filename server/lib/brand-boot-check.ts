/**
 * The site URL lives in two places after the brand file refactor: shared/brand.ts
 * (client, build time) and the APP_URL env (server, runtime). At the flip both
 * must change. This warns at boot when they disagree. A warning, not a refusal:
 * the env edit and the deploy land minutes apart during the flip.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0"]);

export function brandBootWarning(appUrl: string | undefined, brandDomain: string): string | null {
  if (!appUrl) return null;
  let host: string;
  try {
    host = new URL(appUrl).hostname;
  } catch {
    return `[brand] APP_URL is not a valid URL: ${appUrl}`;
  }
  if (LOCAL_HOSTS.has(host) || host === brandDomain) return null;
  return `[brand] APP_URL host ${host} differs from brand.ts ${brandDomain} - finish the flip (spec section 10)`;
}
