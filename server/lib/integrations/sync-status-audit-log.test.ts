/**
 * backlog.md line 888: computeShippedThisWeekCount and the live
 * /dashboard/shipped-this-week endpoint both count initiatives from
 * audit_logs rows written with action "initiative_updated" and
 * metadata.status. The PATCH /initiatives/:id route writes that row on a
 * manual edit; the Linear and Jira sync paths (manual "Sync now" button and
 * the hourly runIntegrationSyncJob) updated initiatives.status directly via
 * updateInitiativeInWorkspace without writing it, so a status change driven
 * by an external tool silently dropped out of the count.
 *
 * Contract: a status change during sync writes the same audit_logs row the
 * PATCH handler writes (action "initiative_updated", entityType
 * "initiative", metadata.status). A sync that leaves status unchanged does
 * not write a redundant row (the job runs hourly for every linked
 * initiative; only real transitions should count).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { createAuditLog, getInitiativeInWorkspace, updateInitiativeInWorkspace } = vi.hoisted(() => ({
  createAuditLog: vi.fn(async () => {}),
  getInitiativeInWorkspace: vi.fn(),
  updateInitiativeInWorkspace: vi.fn(async () => ({})),
}));

vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../storage", () => ({ createAuditLog }));
vi.mock("../../storage-scoped", () => ({ getInitiativeInWorkspace, updateInitiativeInWorkspace }));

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
  createAuditLog.mockClear();
  getInitiativeInWorkspace.mockReset();
  updateInitiativeInWorkspace.mockClear();
});

describe("syncJiraInitiative audit log", () => {
  it("writes the initiative_updated audit row when the sync changes status", async () => {
    getInitiativeInWorkspace.mockResolvedValue({ status: "in_progress" });
    fetchMock.mockResolvedValue(
      httpResponse(200, {
        issues: [
          { id: "1", fields: { status: { statusCategory: { key: "done" } } } },
        ],
        isLast: true,
      }),
    );

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(true);
    expect(result.status).toBe("completed");
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        action: "initiative_updated",
        entityType: "initiative",
        entityId: "init-1",
        metadata: expect.objectContaining({ status: "completed" }),
      }),
    );
  });

  it("does not write an audit row when the sync leaves status unchanged", async () => {
    getInitiativeInWorkspace.mockResolvedValue({ status: "not_started" });
    // An empty search, then the project lookup that confirms the project is really empty.
    fetchMock
      .mockResolvedValueOnce(httpResponse(200, { issues: [], isLast: true }))
      .mockResolvedValueOnce(httpResponse(200, { id: "10000", key: "PROJ" }));

    const result = await syncJiraInitiative("ws-1", "init-1", "PROJ", "tok", "cloud-1");

    expect(result.success).toBe(true);
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});

describe("syncLinearInitiative audit log", () => {
  it("writes the initiative_updated audit row when the sync changes status", async () => {
    getInitiativeInWorkspace.mockResolvedValue({ status: "in_progress" });
    fetchMock.mockResolvedValue(
      httpResponse(200, {
        data: {
          project: {
            issues: {
              nodes: [{ id: "L1", identifier: "L-1", title: "t", state: { name: "Done", type: "completed" } }],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      }),
    );

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(true);
    expect(result.status).toBe("completed");
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        action: "initiative_updated",
        entityType: "initiative",
        entityId: "init-1",
        metadata: expect.objectContaining({ status: "completed" }),
      }),
    );
  });

  it("does not write an audit row when the sync leaves status unchanged", async () => {
    getInitiativeInWorkspace.mockResolvedValue({ status: "not_started" });
    fetchMock.mockResolvedValue(
      httpResponse(200, { data: { project: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } }),
    );

    const result = await syncLinearInitiative("ws-1", "init-1", "proj-1", "tok");

    expect(result.success).toBe(true);
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});
