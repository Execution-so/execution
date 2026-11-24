// Wire contract for the server's own GitHub App: whether it has one, and
// registering one from inside the product (self-hosted only). One file for the
// routes (server/routes/github-app.ts) and the client hooks
// (client/src/hooks/use-github-app.ts), so the two cannot drift.

/**
 * A GitHub organization's login, as it shows in the organization's address:
 * letters and digits, with single hyphens inside. The form checks it before the
 * server does, and the server puts it into an address on github.com.
 */
export const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
export const GITHUB_LOGIN_MAX = 39;

export interface GithubAppStatus {
  /** This server has a GitHub App to install. */
  configured: boolean;
  /** The caller may create one from here, through GitHub's manifest flow. */
  canRegister: boolean;
  /** The address GitHub sends the browser back to: the server's APP_URL. */
  appUrl: string;
}

export interface GithubAppManifestStart {
  /** Where the browser posts the form: an address on github.com. */
  action: string;
  /** The form's one field, `manifest`: the app's description, as JSON. */
  manifest: string;
}
