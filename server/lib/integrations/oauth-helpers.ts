import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

function getEncryptionKey(): Buffer {
  const key = process.env.ENCRYPTION_KEY;
  if (!key || key.length < 32) {
    throw new Error(
      "ENCRYPTION_KEY environment variable is required and must be at least 32 characters. Generate with: openssl rand -hex 32",
    );
  }
  // Derive a 32-byte AES-256 key. NOTE: The salt is fixed per-application
  // rather than per-record for backwards compatibility with existing ciphertexts.
  // Acceptable only because ENCRYPTION_KEY is now required to be strong random
  // bytes (not a passphrase).
  return crypto.scryptSync(key, "getvelocity-salt", 32);
}

/**
 * Encrypt credentials object to a string for safe DB storage.
 * Throws if ENCRYPTION_KEY is not set — no plaintext fallback.
 */
export function encryptCredentials(credentials: Record<string, any>): string {
  const key = getEncryptionKey();
  const plaintext = JSON.stringify(credentials);

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");

  const authTag = cipher.getAuthTag();

  // Format: iv:authTag:encrypted
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

/**
 * Decrypt credentials string back to an object.
 * Handles legacy `plain:` base64 records transparently so the server keeps
 * working during the one-time re-encryption migration. New writes always go
 * through `encryptCredentials` which uses real AES-256-GCM.
 */
export function decryptCredentials(encryptedStr: string): Record<string, any> {
  if (typeof encryptedStr !== "string") {
    // Already an object (JSONB column returned as object)
    return encryptedStr as any;
  }

  // Legacy format from before ENCRYPTION_KEY was required. Reading is kept
  // for rollback safety; the migration script re-encrypts all such rows.
  if (encryptedStr.startsWith("plain:")) {
    const base64 = encryptedStr.slice(6);
    return JSON.parse(Buffer.from(base64, "base64").toString("utf8"));
  }

  const key = getEncryptionKey();

  const parts = encryptedStr.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted credentials format");
  }

  const [ivHex, authTagHex, encrypted] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");

  return JSON.parse(decrypted);
}

interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
}

const OAUTH_CONFIGS: Record<string, () => OAuthConfig | null> = {
  jira: () => {
    const clientId = process.env.JIRA_CLIENT_ID;
    const clientSecret = process.env.JIRA_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    return {
      clientId,
      clientSecret,
      authorizeUrl: "https://auth.atlassian.com/authorize",
      tokenUrl: "https://auth.atlassian.com/oauth/token",
      // Atlassian issues a refresh token only when offline_access is asked for.
      // Without it the access token dies after an hour and nothing can renew it.
      scopes: ["read:jira-work", "write:jira-work", "read:jira-user", "offline_access"],
    };
  },
  linear: () => {
    const clientId = process.env.LINEAR_CLIENT_ID;
    const clientSecret = process.env.LINEAR_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    return {
      clientId,
      clientSecret,
      authorizeUrl: "https://linear.app/oauth/authorize",
      tokenUrl: "https://api.linear.app/oauth/token",
      scopes: ["read", "write"],
    };
  },
  clickup: () => {
    const clientId = process.env.CLICKUP_CLIENT_ID;
    const clientSecret = process.env.CLICKUP_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    return {
      clientId,
      clientSecret,
      authorizeUrl: "https://app.clickup.com/api",
      tokenUrl: "https://api.clickup.com/api/v2/oauth/token",
      scopes: [],
    };
  },
  slack: () => {
    const clientId = process.env.SLACK_CLIENT_ID;
    const clientSecret = process.env.SLACK_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    return {
      clientId,
      clientSecret,
      authorizeUrl: "https://slack.com/oauth/v2/authorize",
      tokenUrl: "https://slack.com/api/oauth.v2.access",
      // channels:read is required for conversations.list to return public channels.
      // Without it Slack returns 200 with {ok:false, error:"missing_scope"} and we
      // silently persist channels:[], leaving Pace unable to resolve channel names.
      scopes: ["chat:write", "chat:write.public", "users:read", "app_mentions:read", "channels:read", "channels:history", "im:history", "commands"],
    };
  },
};

/**
 * Get OAuth authorization URL for the given integration type.
 * Returns null if the integration's env vars are not configured.
 * `scopes` replaces the tool's own list (the free edition asks for read access only).
 */
export function getOAuthUrl(
  type: string,
  state: string,
  redirectUri: string,
  scopes?: string[],
): string | null {
  const configFn = OAUTH_CONFIGS[type];
  if (!configFn) return null;

  const config = configFn();
  if (!config) return null;

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    scope: (scopes ?? config.scopes).join(" "),
  });

  // Jira requires audience parameter
  if (type === "jira") {
    params.set("audience", "api.atlassian.com");
    params.set("prompt", "consent");
  }

  return `${config.authorizeUrl}?${params.toString()}`;
}

/**
 * Exchange an OAuth authorization code for access/refresh tokens.
 */
export async function exchangeCodeForTokens(
  type: string,
  code: string,
  redirectUri: string
): Promise<Record<string, any> | null> {
  const configFn = OAUTH_CONFIGS[type];
  if (!configFn) return null;

  const config = configFn();
  if (!config) return null;

  const body: Record<string, string> = {
    grant_type: "authorization_code",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: redirectUri,
  };

  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error(`OAuth token exchange failed for ${type}:`, errorText);
    return null;
  }

  const tokens = await response.json();

  // Store the time we obtained the token so we can check expiry later
  tokens.obtained_at = Date.now();

  return tokens;
}

/**
 * Refresh an OAuth access token using a refresh_token.
 * Returns new tokens if refresh succeeds, null otherwise.
 */
export async function refreshAccessToken(
  type: string,
  refreshToken: string
): Promise<Record<string, any> | null> {
  const configFn = OAUTH_CONFIGS[type];
  if (!configFn) return null;

  const config = configFn();
  if (!config) return null;

  const body: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  };

  try {
    const response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[Token Refresh] Failed for ${type}:`, errorText);
      return null;
    }

    const tokens = await response.json();
    tokens.obtained_at = Date.now();
    console.log(`[Token Refresh] Successfully refreshed ${type} access token`);
    return tokens;
  } catch (err: any) {
    console.error(`[Token Refresh] Error for ${type}:`, err.message);
    return null;
  }
}

/**
 * Check if an OAuth token needs refreshing (expired or expiring within 5 minutes).
 */
export function tokenNeedsRefresh(credentials: Record<string, any>): boolean {
  if (!credentials.refresh_token) return false; // No refresh token = long-lived token
  if (!credentials.expires_in) return false; // No expiry info

  const obtainedAt = credentials.obtained_at || 0;
  if (!obtainedAt) return true; // No timestamp = assume needs refresh

  const expiresAt = obtainedAt + (credentials.expires_in * 1000);
  const bufferMs = 5 * 60 * 1000; // 5 minute buffer
  return Date.now() > (expiresAt - bufferMs);
}
