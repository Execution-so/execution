/**
 * H14 + M12 (docs/code-review-2026-07-07.md). Four callers (jira-sync,
 * linear-sync, the initiatives sync route, agent-router) each ran their own
 * decrypt -> tokenNeedsRefresh -> refreshAccessToken -> persist dance with no
 * coordination. Atlassian rotates refresh tokens (single use), so when the
 * 30-min sync, the projects route and a Pace tool refreshed at once the loser's
 * refresh failed and marked the integration status: "error", possibly after
 * the winner had stored fresh credentials, and every credential getter
 * requires status === "active", so the integration stayed dead until a manual
 * reconnect (H14). The refresh also replaced the credentials wholesale, so a
 * response without refresh_token lost it for good (M12).
 *
 * getFreshCredentials is the one place all four now go through.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const oauth = vi.hoisted(() => ({ refreshAccessToken: vi.fn() }));
vi.mock("./oauth-helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./oauth-helpers")>()),
  // Plain JSON in place of AES so the test can read what was persisted.
  encryptCredentials: (c: Record<string, unknown>) => JSON.stringify(c),
  decryptCredentials: (s: string) => JSON.parse(s),
  refreshAccessToken: oauth.refreshAccessToken,
}));
const storage = vi.hoisted(() => ({ getIntegrationByType: vi.fn() }));
vi.mock("../../storage", () => storage);
const scoped = vi.hoisted(() => ({ updateIntegrationInWorkspace: vi.fn(async () => ({})) }));
vi.mock("../../storage-scoped", () => scoped);

import { getFreshCredentials } from "./fresh-credentials";

const HOUR = 3600;
const STALE = { access_token: "old", refresh_token: "r-old", expires_in: HOUR, obtained_at: Date.now() - 2 * HOUR * 1000 };
const FRESH = { access_token: "new", refresh_token: "r-new", expires_in: HOUR, obtained_at: Date.now() };
const row = (creds: Record<string, unknown>, id = "int-1") => ({
  id,
  workspaceId: "ws-1",
  integrationType: "jira",
  status: "active",
  credentials: JSON.stringify(creds),
});
// Refresh that resolves on demand so two callers can be in flight together.
function deferredRefresh() {
  let resolve!: (v: Record<string, unknown> | null) => void;
  oauth.refreshAccessToken.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  return (v: Record<string, unknown> | null) => resolve(v);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getFreshCredentials", () => {
  it("returns the stored credentials without a network call when they are still valid", async () => {
    const creds = await getFreshCredentials(row(FRESH));
    expect(creds?.access_token).toBe("new");
    expect(oauth.refreshAccessToken).not.toHaveBeenCalled();
    expect(scoped.updateIntegrationInWorkspace).not.toHaveBeenCalled();
  });

  it("refreshes once for two concurrent callers of the same integration (H14)", async () => {
    const finish = deferredRefresh();
    const a = getFreshCredentials(row(STALE));
    const b = getFreshCredentials(row(STALE));
    finish({ access_token: "new", refresh_token: "r-new", expires_in: HOUR, obtained_at: Date.now() });

    const [ca, cb] = await Promise.all([a, b]);
    expect(oauth.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(ca?.access_token).toBe("new");
    expect(cb?.access_token).toBe("new");
    expect(scoped.updateIntegrationInWorkspace).toHaveBeenCalledTimes(1);
  });

  it("keeps the old refresh_token when the provider's response omits it (M12)", async () => {
    oauth.refreshAccessToken.mockResolvedValueOnce({ access_token: "new", expires_in: HOUR, obtained_at: Date.now() });

    const creds = await getFreshCredentials(row(STALE));

    expect(creds?.refresh_token).toBe("r-old");
    const persisted = JSON.parse(scoped.updateIntegrationInWorkspace.mock.calls[0][2].credentials);
    expect(persisted.refresh_token).toBe("r-old");
    expect(persisted.access_token).toBe("new");
  });

  it("uses credentials another caller already rotated instead of marking the integration broken (H14 loser)", async () => {
    oauth.refreshAccessToken.mockResolvedValueOnce(null); // our single-use refresh token was already spent
    storage.getIntegrationByType.mockResolvedValueOnce(row(FRESH)); // ...by a caller that stored the result

    const creds = await getFreshCredentials(row(STALE));

    expect(creds?.access_token).toBe("new");
    expect(scoped.updateIntegrationInWorkspace).not.toHaveBeenCalledWith("int-1", "ws-1", { status: "error" });
  });

  it("marks the integration status: error and returns null when the refresh really failed", async () => {
    oauth.refreshAccessToken.mockResolvedValueOnce(null);
    storage.getIntegrationByType.mockResolvedValueOnce(row(STALE)); // row unchanged: nobody else refreshed

    const creds = await getFreshCredentials(row(STALE));

    expect(creds).toBeNull();
    expect(scoped.updateIntegrationInWorkspace).toHaveBeenCalledWith("int-1", "ws-1", { status: "error" });
  });

  it("returns null without touching the row when the credentials cannot be decrypted", async () => {
    const creds = await getFreshCredentials({ ...row(STALE), credentials: "not-json" });
    expect(creds).toBeNull();
    expect(scoped.updateIntegrationInWorkspace).not.toHaveBeenCalled();
  });
});
