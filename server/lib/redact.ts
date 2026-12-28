/**
 * Recursive redaction + size-capping of arbitrary payloads.
 *
 * Two consumers, one implementation:
 *  - the request logger in `server/index.ts` (keeps credentials out of Railway logs)
 *  - the onboarding metric resolver (keeps credentials out of the phase-2 prompt)
 *
 * Kept dependency-free on purpose: `server/index.ts` imports this on the hot
 * request path, so it must not drag in the Anthropic SDK or Composio client.
 */

// acceptUrl carries an invitation token (handed to the admin when the server
// sends no email); authUrl carries a signed OAuth state; checkoutUrl and
// portalUrl open a workspace's Stripe checkout and billing portal (D11).
const SECRET_KEY_RE = /token|secret|key|password|authorization|acceptUrl|authUrl|checkoutUrl|portalUrl/i;
const STRING_CAP = 2000;
const ARRAY_CAP = 50;
const MAX_DEPTH = 8;

/**
 * Recursively redacts secret-keyed fields AND caps sizes at EVERY depth.
 * At MAX_DEPTH, returns a safe sentinel instead of passing raw data through.
 * Pure — does not mutate the input.
 */
export function redactAndCap(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[truncated: nested too deep]";
  if (typeof value === "string") {
    return value.length > STRING_CAP ? `${value.slice(0, STRING_CAP)}…[truncated]` : value;
  }
  if (Array.isArray(value)) {
    const sliced = value.length > ARRAY_CAP ? value.slice(0, ARRAY_CAP) : value;
    return sliced.map((el) => redactAndCap(el, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY_RE.test(k) ? "[redacted]" : redactAndCap(val, depth + 1);
    }
    return out;
  }
  // primitives (number / boolean / null / undefined) pass through
  return value;
}

/**
 * Build the one-line access-log entry for an /api request.
 *
 * The response body is redacted before it is serialized: login, signup, refresh
 * and api-key-mint responses all carry live credentials in their body, and this
 * line goes to stdout (Railway logs) in cleartext.
 */
export function buildApiLogLine(
  method: string,
  path: string,
  statusCode: number,
  durationMs: number,
  body: unknown,
): string {
  const line = `${method} ${path} ${statusCode} in ${durationMs}ms`;
  // Personal searches, roadmap previews and unscheduled ideas are private workspace content.
  if (body === undefined || /\/(?:shared-)?roadmaps(?:\/|$)/.test(path)) return line;
  return `${line} :: ${JSON.stringify(redactAndCap(body))}`;
}
