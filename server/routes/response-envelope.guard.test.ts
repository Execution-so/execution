/**
 * Every response a route writes for our own client is the envelope,
 * `{ success: true, data }` or `{ success: false, error }`, which the client
 * unwraps (dataQueryFn). A route test asserts its own body, but most do not,
 * so this reads the route files instead, and the middleware in front of them,
 * whose 401 and 403 answers reach the same client.
 *
 * KNOWN is the whole list of bodies left bare on purpose: callers we do not
 * own (Slack, GitHub webhooks, OAuth setup errors), the privacy export file,
 * the token refresh the client reads before anything else, the public
 * beta stats, and remote MCP (/mcp), whose clients read JSON-RPC errors. A new bare body fails here; so does a stale entry.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const KNOWN = [
  "auth.ts: { accessToken, refreshToken: newRefreshToken }",
  "beta.ts: { joined, spotsLeft, totalSpots: BETA_TOTAL_SPOTS }",
  "beta.ts: { joined: 0, spotsLeft: BETA_TOTAL_SPOTS, totalSpots: BETA_TOTAL_SPOTS }",
  "github-auth.ts: { error: \"GitHub OAuth not configured\" }",
  // MCP answers a locked workspace in JSON-RPC, as mcp.ts does (trial end lock, D8).
  "../middleware/api-key-auth.ts: { jsonrpc: \"2.0\", error: { code: -32001, message: TRIAL_ENDED_MESSAGE }, id: null }",
  "mcp.ts: { jsonrpc: \"2.0\", error: { code: -32000, message: \"Content-Type must be application/json\" }, id: nul",
  "mcp.ts: { jsonrpc: \"2.0\", error: { code: -32600, message: \"Batch requests are not supported\" }, id: null }",
  "mcp.ts: { jsonrpc: \"2.0\", error: { code: -32603, message: \"Internal server error\" }, id: null }",
  "github-webhook.ts: { accepted: false, reason: \"queue full\" }",
  "github-webhook.ts: { accepted: true }",
  "github-webhook.ts: { error: \"invalid signature\" }",
  "google-auth.ts: { error: \"Google OAuth not configured\" }",
  "privacy-audit.ts: { exportedAt: new Date(",
  "slack-bot.ts: result.body",
  "slack-bot.ts: { challenge: event.challenge }",
  "slack-bot.ts: { error: \"Invalid Slack signature\" }",
  "slack-bot.ts: { error: \"Invalid Slack signature\" }",
  "slack-bot.ts: { error: \"Invalid Slack signature\" }",
  "slack-bot.ts: { error: \"Invalid payload\" }",
  "slack-bot.ts: { ok: true }",
  "slack-bot.ts: { ok: true }",
];

const MIDDLEWARE = join(__dirname, "../middleware");
/** Route files by their path under routes/, middleware as ../middleware/<file>. */
const sources = [
  ...readdirSync(__dirname, { recursive: true, encoding: "utf8" }),
  ...readdirSync(MIDDLEWARE).map((f) => join("../middleware", f)),
];

describe("route and middleware response bodies", () => {
  it("are the envelope, apart from the known bare ones", () => {
    const bare: string[] = [];
    for (const file of sources) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      const src = readFileSync(join(__dirname, file), "utf8");
      // res.json(x) or res.status(n).json(x); `await res.json()` reads a fetch and has no argument.
      for (const m of src.matchAll(/\bres(?:\s*\.status\([^)]*\))?\s*\.json\(\s*([^)\s][^)]{0,99})/g)) {
        if (/^\{\s*success\b/.test(m[1])) continue;
        bare.push(`${file}: ${m[1].replace(/\s+/g, " ").trim()}`);
      }
    }
    // The public edition has no paid route files, so their entries are not expected there.
    const expected = KNOWN.filter((k) => existsSync(join(__dirname, k.split(":")[0])));
    expect(bare.sort()).toEqual(expected.sort());
  });
});
