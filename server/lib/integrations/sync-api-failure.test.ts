/**
 * C8 from docs/code-review-2026-07-07.md: a failed Jira/Linear API call was
 * treated as "the project has 0 issues". The sync then wrote 0% /
 * not_started over the initiative's real progress and reported success, so
 * one expired token or a single 429 during the scheduled sweep silently
 * zeroed every linked initiative in the workspace.
 *
 * Contract: an API failure (non-2xx, GraphQL errors, or an inaccessible
 * project) makes the sync return success:false and NOT touch the initiative.
 * A genuine empty project still syncs to 0 (control cases).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../storage-scoped", () => ({
  updateInitiativeInWorkspace: vi.fn(async () => ({})),
  getInitiativeInWorkspace: vi.fn(async () => ({ status: "not_started" })),
}));
vi.mock("../../storage", () => ({ createAuditLog: vi.fn(async () => {}) }));

import { updateInitiativeInWorkspace } from "../../storage-scoped";
import { syncJiraInitiative } from "./jira-sync";
import { syncLinearInitiative } from "./linear-sync";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function httpResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(updateInitiativeInWorkspace).mockClear();
});

describe("syncJiraInitiative on API failure", () => {
  it("returns success:false and does not touch the initiative on a non-2xx response", async () => {
    fetchMock.mockResolvedValue(httpResponse(401, { message: "expired token" }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/401/);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  it("returns success:false and does not touch the initiative when a 200 carries no issues array", async () => {
    fetchMock.mockResolvedValue(httpResponse(200, { values: [{ id: "1" }] }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(false);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  // /rest/api/3/search answered 400 for a project the token could not see.
  // search/jql runs with validation off (Atlassian CHANGE-2046), so the same
  // project can read as a 200 with zero issues. The sync asks Jira for the
  // project before it believes an empty result.
  const emptySearch = () => httpResponse(200, { issues: [], isLast: true });

  it("returns success:false and does not touch the initiative when the project is missing or inaccessible", async () => {
    fetchMock
      .mockResolvedValueOnce(emptySearch())
      .mockResolvedValueOnce(httpResponse(404, { errorMessages: ["not found"] }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/PROJ.*404/);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  it("returns success:false and does not touch the initiative when the project is archived", async () => {
    fetchMock
      .mockResolvedValueOnce(emptySearch())
      .mockResolvedValueOnce(httpResponse(200, { id: "10000", key: "PROJ", archived: true }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(false);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  it("still syncs a genuinely empty project to 0 (control)", async () => {
    fetchMock
      .mockResolvedValueOnce(emptySearch())
      .mockResolvedValueOnce(httpResponse(200, { id: "10000", key: "PROJ" }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(true);
    expect(result.progressPercentage).toBe(0);
    expect(updateInitiativeInWorkspace).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetchMock.mock.calls[1][0])).pathname).toBe("/ex/jira/cloud-1/rest/api/3/project/PROJ");
  });
});

describe("syncLinearInitiative on API failure", () => {
  it("returns success:false and does not touch the initiative on a non-2xx response", async () => {
    fetchMock.mockResolvedValue(httpResponse(429, { message: "rate limited" }));

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/429/);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  it("returns success:false and does not touch the initiative on GraphQL errors", async () => {
    fetchMock.mockResolvedValue(
      httpResponse(200, { errors: [{ message: "Not authenticated" }], data: null }),
    );

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Not authenticated/);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  it("returns success:false and does not touch the initiative when the project is missing or inaccessible", async () => {
    fetchMock.mockResolvedValue(httpResponse(200, { data: { project: null } }));

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(false);
    expect(updateInitiativeInWorkspace).not.toHaveBeenCalled();
  });

  it("still syncs a genuinely empty project to 0 (control)", async () => {
    fetchMock.mockResolvedValue(httpResponse(200, { data: { project: { issues: { nodes: [] } } } }));

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(true);
    expect(updateInitiativeInWorkspace).toHaveBeenCalledTimes(1);
  });
});
