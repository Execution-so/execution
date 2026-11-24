import { describe, it, expect, vi } from "vitest";

vi.mock("../integrations/integration-helpers", () => ({
  getJiraBrowseUrl: vi.fn(async (wid: string, key: string) =>
    wid === "ws-disconnected" ? null : `https://acme.atlassian.net/browse/${key}`),
  getLinearIssueUrl: vi.fn(async () => "https://linear.app/x"),
  getClickUpTaskUrl: vi.fn(async () => "https://app.clickup.com/t/X"),
  getSlackChannelUrl: vi.fn(async () => "https://acme.slack.com/archives/X"),
}));

import { validateCitations } from "./citation-validator";

describe("validateCitations", () => {
  it("valid citation with URL from evidence: passes through", async () => {
    const { validated, dropped } = await validateCitations(
      [{ ref: 1, row_id: "GV-42" }],
      new Map([["GV-42", { source: "jira_issue", external_url: "https://j/GV-42" }]]),
      "ws-1",
    );
    expect(validated).toEqual([{ ref: 1, row_id: "GV-42", source: "jira_issue", external_url: "https://j/GV-42" }]);
    expect(dropped).toEqual([]);
  });

  it("fabricated row_id: dropped + logged", async () => {
    const { validated, dropped } = await validateCitations(
      [{ ref: 1, row_id: "GV-999-fake" }],
      new Map([["GV-42", { source: "jira_issue" }]]),
      "ws-1",
    );
    expect(validated).toEqual([]);
    expect(dropped[0]).toMatchObject({ row_id: "GV-999-fake", reason: "not_in_evidence" });
  });

  it("external source missing tool URL: fallback to integration config", async () => {
    const { validated } = await validateCitations(
      [{ ref: 1, row_id: "GV-42" }],
      new Map([["GV-42", { source: "jira_issue" }]]),
      "ws-1",
    );
    expect(validated[0].external_url).toBe("https://acme.atlassian.net/browse/GV-42");
  });

  it("external source with disconnected integration: KEEP citation, external_url null", async () => {
    const { validated, dropped } = await validateCitations(
      [{ ref: 1, row_id: "GV-42" }],
      new Map([["GV-42", { source: "jira_issue" }]]),
      "ws-disconnected",
    );
    expect(validated).toHaveLength(1);
    expect(validated[0].external_url).toBeNull();
    expect(dropped).toEqual([]);
  });

  it("internal source: external_url is null", async () => {
    const { validated } = await validateCitations(
      [{ ref: 1, row_id: "kr_1" }],
      new Map([["kr_1", { source: "key_results" }]]),
      "ws-1",
    );
    expect(validated[0]).toEqual({ ref: 1, row_id: "kr_1", source: "key_results", external_url: null });
  });

  it("mixed valid + fabricated: only valid pass through", async () => {
    const { validated, dropped } = await validateCitations(
      [
        { ref: 1, row_id: "kr_1" },
        { ref: 2, row_id: "GV-fake" },
        { ref: 3, row_id: "GV-42" },
      ],
      new Map([
        ["kr_1", { source: "key_results" }],
        ["GV-42", { source: "jira_issue", external_url: "https://j/GV-42" }],
      ]),
      "ws-1",
    );
    expect(validated.map((v) => v.ref)).toEqual([1, 3]);
    expect(dropped).toHaveLength(1);
  });
});
