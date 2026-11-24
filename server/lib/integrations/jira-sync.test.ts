import { describe, it, expect, vi } from "vitest";

vi.mock("../../db", () => ({ db: {} }));

import { mapJiraIssues } from "./jira-sync";

describe("mapJiraIssues", () => {
  it("maps Jira REST search issues → IssueItem (assignee null, closure from statusCategory/resolution)", () => {
    const payload = { issues: [
      { id: "10001", key: "AB-1", fields: { assignee: null, status: { statusCategory: { key: "indeterminate" } }, updated: "2026-06-10T00:00:00.000+0000", project: { id: "pj1" }, resolution: null } },
      { id: "10002", key: "AB-2", fields: { assignee: { displayName: "S" }, status: { statusCategory: { key: "done" } }, updated: "2026-06-11T00:00:00.000+0000", project: { id: "pj1" }, resolution: { name: "Done" } } },
    ] };
    const items = mapJiraIssues(payload);
    expect(items[0]).toMatchObject({ id: "10001", assignee: null, closedOrMerged: false, projectId: "pj1" });
    expect(items[1]).toMatchObject({ assignee: "S", closedOrMerged: true });
  });
  it("treats a non-null resolution as closure even when statusCategory is non-done", () => {
    const payload = { issues: [
      { id: "10003", key: "AB-3", fields: { assignee: { displayName: "S" }, status: { statusCategory: { key: "indeterminate" } }, updated: "2026-06-12T00:00:00.000+0000", project: { id: "pj1" }, resolution: { name: "Won't Fix" } } },
    ] };
    const items = mapJiraIssues(payload);
    expect(items[0]).toMatchObject({ id: "10003", state: "indeterminate", closedOrMerged: true });
  });
  it("maps the project name, null when the issue has no project", () => {
    const payload = { issues: [
      { id: "10004", fields: { assignee: null, status: { statusCategory: { key: "new" } }, updated: "2026-06-12T00:00:00.000+0000", project: { id: "pj1", key: "PAY", name: "Payments" }, resolution: null } },
      { id: "10005", fields: { assignee: null, status: { statusCategory: { key: "new" } }, updated: "2026-06-12T00:00:00.000+0000", resolution: null } },
    ] };
    expect(mapJiraIssues(payload).map((i) => i.projectName)).toEqual(["Payments", null]);
  });
  it("returns [] for a null/empty payload", () => {
    expect(mapJiraIssues(null)).toEqual([]);
    expect(mapJiraIssues({})).toEqual([]);
  });
});
