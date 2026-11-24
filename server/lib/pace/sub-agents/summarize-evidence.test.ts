import { describe, it, expect } from "vitest";
import { summarizeEvidence } from "./summarize-evidence";
import type { CitationEvidence } from "../citation-evidence-extractor";

const ok = (data: unknown) => ({ status: "ok", data });

describe("summarizeEvidence", () => {
  it("single-source: one-line summary", () => {
    // Real handler shape: bare array under data (not {findings:[...]})
    const calls = [{
      name: "get_drift_findings", input: {},
      output: ok([{ id: "df_1", claim: "Sales dropping", severity: "high", keyResultId: null }]),
    }];
    const ev: CitationEvidence = new Map([["df_1", { source: "drift_findings" }]]);
    const out = summarizeEvidence(ev, calls);
    expect(out).toContain("drift_findings");
    expect(out).toContain("df_1");
  });

  it("multi-source: lines for each distinct source", () => {
    const calls = [
      { name: "search_jira_issues", input: {}, output: ok({ issues: [{ key: "GV-1", summary: "x" }] }) },
      { name: "get_recent_checkins", input: {}, output: ok({ checkins: [{ id: "ci_a", value: 100, date: "2026-05-01" }] }) },
    ];
    const ev: CitationEvidence = new Map([
      ["GV-1", { source: "jira_issue" }],
      ["ci_a", { source: "kr_checkins" }],
    ]);
    const out = summarizeEvidence(ev, calls);
    expect(out).toContain("jira_issue");
    expect(out).toContain("kr_checkins");
  });

  it("stays under 2KB on 4-tool workload", () => {
    // Real handler shape: bare array under data
    const calls = Array.from({ length: 4 }, (_, i) => ({
      name: "get_drift_findings", input: {},
      output: ok([{ id: `df_${i}`, claim: "x".repeat(50), severity: "high", keyResultId: null }]),
    }));
    const ev: CitationEvidence = new Map(
      [0,1,2,3].map((i) => [`df_${i}`, { source: "drift_findings" as const }]),
    );
    const out = summarizeEvidence(ev, calls);
    expect(out.length).toBeLessThan(2048);
  });

  it("nested KR-with-check-ins: surfaces leaf check-in fields", () => {
    const calls = [{
      name: "get_kr_details", input: {},
      output: ok({
        id: "kr_1",
        recentCheckins: [
          { id: "ci_a", value: 1200, date: "2026-05-01" },
          { id: "ci_b", value: 1300, date: "2026-05-08" },
        ],
      }),
    }];
    const ev: CitationEvidence = new Map([
      ["kr_1", { source: "key_results" }],
      ["ci_a", { source: "kr_checkins" }],
      ["ci_b", { source: "kr_checkins" }],
    ]);
    const out = summarizeEvidence(ev, calls);
    expect(out).toMatch(/1200|1300/);
    expect(out).toMatch(/2026-05-01|2026-05-08/);
  });

  it("drift_findings preserves claim + severity (real bare-array shape)", () => {
    // Updated for codex C10 fix: handler returns data as bare array, not {findings:[...]}.
    const calls = [{
      name: "get_drift_findings", input: {},
      output: ok([{ id: "df_1", claim: "Sales velocity dropped 30%", severity: "high", keyResultId: null }]),
    }];
    const ev: CitationEvidence = new Map([["df_1", { source: "drift_findings" }]]);
    const out = summarizeEvidence(ev, calls);
    expect(out).toContain("Sales velocity dropped 30%");
    expect(out).toContain("high");
  });

  // ── REGRESSION(C10): get_drift_findings bare-array shape ────────────────────
  // Handler returns {status:"ok", data: DriftFindingRow[]} — `data` IS the bare
  // array (not {findings:[...]}). The old accessor `data.findings` was always
  // undefined, so claim/severity were never stored in rowFields.
  // These tests use the REAL handler shape and FAIL against the old accessor.

  it("REGRESSION(C10): get_drift_findings bare-array shape — claim + severity stored in rowFields", () => {
    // Old shape:  ok({ findings: [{ id: "df_1", claim: "Sales dropping", severity: "high" }] })
    // Real shape: ok([{ id: "df_1", claim: "Sales dropping", severity: "high" }])
    const calls = [{
      name: "get_drift_findings", input: {},
      output: ok([{ id: "df_1", claim: "Sales velocity dropped 30%", severity: "high", keyResultId: null }]),
    }];
    const ev: CitationEvidence = new Map([["df_1", { source: "drift_findings" }]]);
    const out = summarizeEvidence(ev, calls);
    // With the OLD accessor (data.findings) these values are never stored -> not in output.
    // After the fix they must appear.
    expect(out).toContain("Sales velocity dropped 30%");
    expect(out).toContain("high");
  });

  it("REGRESSION(C10): get_drift_findings bare-array with keyResultId — surfaces keyResultId in row fields", () => {
    // DriftFindingRow has a keyResultId column (CS-finding anchor).
    // The summarizer should surface it so the verifier can cross-reference the KR.
    const calls = [{
      name: "get_drift_findings", input: {},
      output: ok([{ id: "df_2", claim: "Retention signal weak", severity: "medium", keyResultId: "kr_9" }]),
    }];
    const ev: CitationEvidence = new Map([["df_2", { source: "drift_findings" }]]);
    const out = summarizeEvidence(ev, calls);
    expect(out).toContain("Retention signal weak");
    expect(out).toContain("kr_9");
  });

  it("REGRESSION(C10): defensive — null/non-array data does not throw", () => {
    const calls = [
      { name: "get_drift_findings", input: {}, output: ok(null) },
      { name: "get_drift_findings", input: {}, output: ok("not-an-array") },
    ];
    const ev: CitationEvidence = new Map();
    expect(() => summarizeEvidence(ev, calls)).not.toThrow();
  });

  // T0 spike regression (2026-05-18): the `get_recent_checkins` branch must propagate
  // keyResultId + keyResultTitle so the verifier can cross-reference kr_checkins back
  // to KR titles when validating cross-domain synthesis claims. Q3 of the spike
  // over-flagged claims like "X KR's last check-in was Feb 1" because the summarized
  // checkins lacked the KR title to anchor the claim.
  it("get_recent_checkins propagates keyResultTitle for cross-row verifier joins", () => {
    const calls = [{
      name: "get_recent_checkins", input: {},
      output: ok({
        checkins: [{
          id: "ci_x", value: 31, previousValue: 18, delta: 13,
          createdAt: "2026-02-01T10:00:00Z",
          keyResultId: "kr_conv",
          keyResultTitle: "Achieve 40% free-to-paid conversion rate",
        }],
      }),
    }];
    const ev: CitationEvidence = new Map([["ci_x", { source: "kr_checkins" }]]);
    const out = summarizeEvidence(ev, calls);
    expect(out).toContain("Achieve 40% free-to-paid conversion rate");
    expect(out).toContain("kr_conv");
    expect(out).toContain("2026-02-01");
  });
});
