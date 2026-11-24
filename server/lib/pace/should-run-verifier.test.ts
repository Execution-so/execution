import { describe, it, expect } from "vitest";
import { shouldRunVerifier } from "./should-run-verifier";

const ok = (data: unknown) => ({ status: "ok", data });

describe("shouldRunVerifier", () => {
  it("0 tools → false", () => expect(shouldRunVerifier([])).toBe(false));
  it("1 tool → false", () => {
    const calls = [{ name: "get_kr_details", input: {}, output: ok({ id: "kr_1" }) }];
    expect(shouldRunVerifier(calls)).toBe(false);
  });
  it("2 same-source → false", () => {
    const calls = [
      { name: "get_kr_details", input: {}, output: ok({ id: "kr_1" }) },
      { name: "get_kr_details", input: {}, output: ok({ id: "kr_2" }) },
    ];
    expect(shouldRunVerifier(calls)).toBe(false);
  });
  it("2 distinct sources → true", () => {
    const calls = [
      { name: "search_jira_issues", input: {}, output: ok({ issues: [{ key: "GV-1" }] }) },
      // get_drift_findings returns a BARE ARRAY under `data` (not {findings:[...]}).
      // This fixture was stale from before the codex C10 extractor fix (PR #146):
      // the extractor now reads `Array.isArray(data) ? data : []`, so the old
      // {findings:[...]} shape extracted 0 drift sources and this case silently
      // dropped to 1 source → shouldRunVerifier returned false. See
      // citation-evidence-extractor.ts get_drift_findings case + its tests.
      { name: "get_drift_findings", input: {}, output: ok([{ id: "df_1" }]) },
    ];
    expect(shouldRunVerifier(calls)).toBe(true);
  });
  it("mixed read+write: only reads count", () => {
    const calls = [
      { name: "get_kr_details", input: {}, output: ok({ id: "kr_1" }) },
      { name: "create_initiative", input: {}, output: ok({ ok: true }) },
    ];
    expect(shouldRunVerifier(calls)).toBe(false);
  });
});
