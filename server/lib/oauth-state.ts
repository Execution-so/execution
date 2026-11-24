/**
 * HMAC-signed OAuth state parameters.
 *
 * OAuth state params carry the workspaceId through the provider's redirect flow.
 * Without a signature, an attacker can forge the state to link their own OAuth
 * credentials to a victim's workspace. This module signs the payload with
 * SESSION_SECRET so the callback can verify it hasn't been tampered with.
 */

import crypto from "crypto";

function getSigningKey(): string {
  const key = process.env.SESSION_SECRET;
  if (!key) throw new Error("SESSION_SECRET required for OAuth state signing");
  return key;
}

/**
 * Create an HMAC-signed state string from a JSON-serializable payload.
 * Format: base64url(JSON) + "." + hex(HMAC-SHA256)
 */
export function createSignedState(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningKey())
    .update(data)
    .digest("hex");
  return `${data}.${sig}`;
}

/**
 * Verify and decode an HMAC-signed state string.
 * Returns the decoded payload if valid, or null if the signature doesn't match.
 */
export function verifySignedState(state: string): Record<string, unknown> | null {
  const dotIndex = state.lastIndexOf(".");
  if (dotIndex === -1) return null;

  const data = state.slice(0, dotIndex);
  const sig = state.slice(dotIndex + 1);

  const expected = crypto
    .createHmac("sha256", getSigningKey())
    .update(data)
    .digest("hex");

  // Constant-time comparison
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"))) {
      return null;
    }
  } catch {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
