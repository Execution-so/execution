import { describe, it, expect } from "vitest";
import { extractCitationEvidenceFromToolCalls } from "./citation-evidence-extractor";

const ok = (data: unknown) => ({ status: "ok", data });

describe("extractCitationEvidenceFromToolCalls", () => {
  it("search_jira_issues: extracts key + external_url", () => {
    const calls = [{
      name: "search_jira_issues",
      input: {},
      output: ok({
        issues: [{ key: "GV-42", summary: "x", browseUrl: "https://acme.atlassian.net/browse/GV-42" }],
      }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("GV-42")).toEqual({ source: "jira_issue", external_url: "https://acme.atlassian.net/browse/GV-42" });
  });

  it("search_linear_issues: extracts id + url", () => {
    const calls = [{
      name: "search_linear_issues",
      input: {},
      output: ok({ issues: [{ id: "LIN-001", url: "https://linear.app/x" }] }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("LIN-001")).toEqual({ source: "linear_issue", external_url: "https://linear.app/x" });
  });

  it("get_kr_details: extracts kr id + nested checkin ids + nested initiative ids", () => {
    const calls = [{
      name: "get_kr_details", input: {},
      output: ok({
        id: "kr_1",
        recentCheckins: [{ id: "ci_a" }, { id: "ci_b" }],
        linkedInitiatives: [{ id: "init_1" }],
      }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("kr_1")?.source).toBe("key_results");
    expect(e.get("ci_a")?.source).toBe("kr_checkins");
    expect(e.get("init_1")?.source).toBe("initiatives");
  });

  it("get_plan_details: extracts plan + objective + nested kr ids", () => {
    const calls = [{
      name: "get_plan_details", input: {},
      output: ok({
        id: "plan_1",
        objectives: [{ id: "obj_1", keyResults: [{ id: "kr_2" }] }],
      }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("plan_1")?.source).toBe("plans");
    expect(e.get("obj_1")?.source).toBe("objectives");
    expect(e.get("kr_2")?.source).toBe("key_results");
  });

  it("get_drift_findings: extracts finding id + keyResultId (old relatedKrId shape — updated to real handler shape)", () => {
    // Handler returns a bare array under data.data (not {findings:[...]} with relatedKrId).
    // This test was updated as part of the codex C10 latent-bug fix (Task 9).
    const calls = [{
      name: "get_drift_findings", input: {},
      output: ok([{ id: "df_abc", keyResultId: "kr_3" }]),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("df_abc")?.source).toBe("drift_findings");
    expect(e.get("kr_3")?.source).toBe("key_results");
  });

  it("get_recent_checkins: extracts checkin ids", () => {
    const calls = [{
      name: "get_recent_checkins", input: {},
      output: ok({ checkins: [{ id: "ci_x" }, { id: "ci_y" }] }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("ci_x")?.source).toBe("kr_checkins");
  });

  it("search_slack_channels: extracts channel id + slack URL", () => {
    const calls = [{
      name: "search_slack_channels", input: {},
      output: ok({ channels: [{ id: "C01", url: "https://acme.slack.com/archives/C01" }] }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("C01")).toEqual({ source: "slack_channel", external_url: "https://acme.slack.com/archives/C01" });
  });

  it("priority: jira beats hypothetical lower-priority match for same row_id", () => {
    const calls = [{
      name: "search_jira_issues", input: {},
      output: ok({ issues: [{ key: "GV-42", browseUrl: "https://j/GV-42" }] }),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("GV-42")?.source).toBe("jira_issue");
  });

  it("multiple tools: accumulates all evidence", () => {
    const calls = [
      // drift findings use bare-array shape (codex C10 fix)
      { name: "get_drift_findings", input: {}, output: ok([{ id: "df_1" }]) },
      { name: "search_jira_issues", input: {}, output: ok({ issues: [{ key: "GV-1", browseUrl: "https://j/1" }] }) },
      { name: "get_recent_checkins", input: {}, output: ok({ checkins: [{ id: "ci_1" }] }) },
    ];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.size).toBe(3);
  });

  it("error status or empty data: skipped", () => {
    const calls = [
      { name: "search_jira_issues", input: {}, output: { status: "error", data: null } },
      { name: "get_drift_findings", input: {}, output: ok({ findings: [] }) },
    ];
    expect(extractCitationEvidenceFromToolCalls(calls).size).toBe(0);
  });

  // ── Task 9: CS-signals / Drift Radar — latent-bug fix (codex C10) ──────────
  // The handler returns {status:"ok", data: DriftFindingRow[]} — a bare array
  // under `data`, NOT an object with a `findings` key and a `relatedKrId` field.
  // These tests use the REAL handler shape and FAIL against the old accessor.

  it("REGRESSION(C10): get_drift_findings bare-array shape — id extracts as drift_findings (latent bug: extractor read data.findings which never existed)", () => {
    // Handler shape: output.data IS the array (not output.data.findings).
    const calls = [{
      name: "get_drift_findings",
      input: {},
      output: ok([{ id: "f1", keyResultId: null }]),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("f1")?.source).toBe("drift_findings");
  });

  it("get_drift_findings bare-array with keyResultId — id extracts as drift_findings AND keyResultId extracts as key_results", () => {
    const calls = [{
      name: "get_drift_findings",
      input: {},
      output: ok([{ id: "f2", keyResultId: "kr9" }]),
    }];
    const e = extractCitationEvidenceFromToolCalls(calls);
    expect(e.get("f2")?.source).toBe("drift_findings");
    expect(e.get("kr9")?.source).toBe("key_results");
  });

  it("get_drift_findings bare-array: defensive — missing/non-array data does not throw and adds no entries", () => {
    const calls = [
      { name: "get_drift_findings", input: {}, output: ok(null) },
      { name: "get_drift_findings", input: {}, output: ok("not-an-array") },
      { name: "get_drift_findings", input: {}, output: ok({}) },
    ];
    expect(() => extractCitationEvidenceFromToolCalls(calls)).not.toThrow();
    expect(extractCitationEvidenceFromToolCalls(calls).size).toBe(0);
  });
});
