import { describe, it, expect, vi } from "vitest";

vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../storage", () => ({
  getIntegrationByType: vi.fn(async () => ({ id: "int-1", status: "active", substrate: "native", credentials: "enc" })),
  createAuditLog: vi.fn(),
}));
vi.mock("./fresh-credentials", () => ({ getFreshCredentials: vi.fn(async () => ({ access_token: "tok" })) }));

import { mapLinearIssues, listLinearIssues } from "./linear-sync";

describe("mapLinearIssues", () => {
  it("maps Linear GraphQL issue nodes → IssueItem (assignee null when unassigned)", () => {
    const gql = { issues: { nodes: [
      { id: "L1", assignee: null, state: { type: "started" }, updatedAt: "2026-06-10", project: { id: "pj1" }, completedAt: null },
      { id: "L2", assignee: { name: "S" }, state: { type: "completed" }, updatedAt: "2026-06-11", project: { id: "pj1" }, completedAt: "2026-06-11" },
    ] } };
    const items = mapLinearIssues(gql);
    expect(items[0]).toMatchObject({ id: "L1", assignee: null, closedOrMerged: false, projectId: "pj1" });
    expect(items[1]).toMatchObject({ assignee: "S", closedOrMerged: true });
  });
  it("treats completedAt as closure even when state.type is non-terminal", () => {
    const gql = { issues: { nodes: [
      { id: "L3", assignee: null, state: { type: "started" }, updatedAt: "2026-06-12", project: { id: "pj2" }, completedAt: "2026-06-12" },
    ] } };
    const items = mapLinearIssues(gql);
    expect(items[0]).toMatchObject({ id: "L3", state: "started", closedOrMerged: true });
  });
  it("maps the project name, null when the issue has no project", () => {
    const gql = { issues: { nodes: [
      { id: "L4", assignee: null, state: { type: "started" }, updatedAt: "2026-06-12", project: { id: "pj1", name: "Payments" }, completedAt: null },
      { id: "L5", assignee: null, state: { type: "started" }, updatedAt: "2026-06-12", project: null, completedAt: null },
    ] } };
    expect(mapLinearIssues(gql).map((i) => i.projectName)).toEqual(["Payments", null]);
  });
  it("returns [] for a null/empty payload", () => {
    expect(mapLinearIssues(null)).toEqual([]);
    expect(mapLinearIssues({})).toEqual([]);
  });
});

describe("listLinearIssues", () => {
  it("asks Linear for each issue's project name, and maps it", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { issues: { nodes: [
        { id: "L1", assignee: null, state: { type: "started" }, updatedAt: "2026-06-12", project: { id: "pj1", name: "Payments" }, completedAt: null },
      ] } } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { items } = await listLinearIssues("ws-1");
      const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
      expect(body.query).toContain("project { id name }");
      expect(items[0].projectName).toBe("Payments");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
