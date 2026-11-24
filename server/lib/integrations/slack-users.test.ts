/**
 * Unit tests for the slack-users lookup helper. The helper translates one of
 * OUR internal `users.id` UUIDs (via email) to a Slack U… id by calling
 * `users.lookupByEmail`. Every failure mode must return `null` so the Ch.4
 * Send DM proposer can drop the action gracefully (band-only UX instead of
 * a dead chip).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Storage mock — getIntegrationByType returns a canned row OR null.
const mockGetIntegration = vi.fn();
vi.mock("../../storage", () => ({
  getIntegrationByType: (...args: unknown[]) => mockGetIntegration(...args),
}));

// OAuth credential decrypt — returns whatever object we want for each test.
const mockDecrypt = vi.fn();
vi.mock("./oauth-helpers", () => ({
  decryptCredentials: (...args: unknown[]) => mockDecrypt(...args),
}));

import { resolveSlackUserIdByEmail } from "./slack-users";

const ORIGINAL_FETCH = global.fetch;

function mockFetchOnce(body: unknown, status = 200) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: status < 400,
    status,
    json: async () => body,
  }) as any;
}

beforeEach(() => {
  mockGetIntegration.mockReset();
  mockDecrypt.mockReset();
});

afterEach(() => {
  global.fetch = ORIGINAL_FETCH;
});

describe("resolveSlackUserIdByEmail", () => {
  it("returns null when email is empty", async () => {
    const result = await resolveSlackUserIdByEmail("ws_1", "");
    expect(result).toBeNull();
    // No DB or Slack API call should have happened.
    expect(mockGetIntegration).not.toHaveBeenCalled();
  });

  it("returns null when no Slack integration is connected", async () => {
    mockGetIntegration.mockResolvedValue(null);
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBeNull();
  });

  it("returns null when Slack integration is inactive", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "disconnected",
      credentials: "encrypted",
    });
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBeNull();
  });

  it("returns null when credentials fail to decrypt", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "broken",
    });
    mockDecrypt.mockImplementation(() => {
      throw new Error("decryption failed");
    });
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBeNull();
  });

  it("returns null when decrypted creds have no access_token", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "encrypted",
    });
    mockDecrypt.mockReturnValue({});
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBeNull();
  });

  it("calls Slack lookupByEmail and returns the user id on ok response", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "encrypted",
    });
    mockDecrypt.mockReturnValue({ access_token: "xoxb-test" });
    mockFetchOnce({ ok: true, user: { id: "U04ABC123" } });
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBe("U04ABC123");
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("users.lookupByEmail");
    expect(url).toContain("email=alice%40example.com");
    expect((init as any).headers.Authorization).toBe("Bearer xoxb-test");
  });

  it("URL-encodes special characters in the email", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "encrypted",
    });
    mockDecrypt.mockReturnValue({ access_token: "xoxb-test" });
    mockFetchOnce({ ok: true, user: { id: "U_X" } });
    await resolveSlackUserIdByEmail("ws_1", "first+last@sub.example.com");
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("first%2Blast%40sub.example.com");
  });

  it("returns null on users_not_found", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "encrypted",
    });
    mockDecrypt.mockReturnValue({ access_token: "xoxb-test" });
    mockFetchOnce({ ok: false, error: "users_not_found" });
    const result = await resolveSlackUserIdByEmail("ws_1", "missing@example.com");
    expect(result).toBeNull();
  });

  it("returns null on missing_scope", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "encrypted",
    });
    mockDecrypt.mockReturnValue({ access_token: "xoxb-test" });
    mockFetchOnce({ ok: false, error: "missing_scope" });
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBeNull();
  });

  it("returns null when fetch itself throws", async () => {
    mockGetIntegration.mockResolvedValue({
      status: "active",
      credentials: "encrypted",
    });
    mockDecrypt.mockReturnValue({ access_token: "xoxb-test" });
    global.fetch = vi.fn().mockRejectedValue(new Error("network")) as any;
    const result = await resolveSlackUserIdByEmail("ws_1", "alice@example.com");
    expect(result).toBeNull();
  });
});
