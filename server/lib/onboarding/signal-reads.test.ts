import { describe, it, expect } from "vitest";
import { runSourceReads, type SourceReader } from "./signal-reads";

describe("runSourceReads", () => {
  it("fans out concurrently and isolates a failing source", async () => {
    const ok: SourceReader = async () => ({ source: "linear", read: "ok", issues: [{ id: "1", assignee: null, state: "started", closedOrMerged: false, updatedAt: "2026-06-01", projectId: "p1" }] });
    const boom: SourceReader = async () => { throw new Error("network"); };
    const bundle = await runSourceReads([ok, boom], { now: new Date("2026-06-14T00:00:00Z"), wholeRunMs: 5000 });
    expect(bundle.sources.linear?.read).toBe("ok");
    expect(bundle.sources.linear?.issues).toHaveLength(1);
    // A thrown reader degrades to read:"failed", never crashes the bundle.
    expect(Object.values(bundle.sources).some((s) => s.read === "failed")).toBe(true);
  });

  it("marks a source that exceeds the per-source timeout as failed (no partial crash)", async () => {
    const slow: SourceReader = () => new Promise((r) => setTimeout(() => r({ source: "jira", read: "ok", issues: [] }), 10_000));
    (slow as any).sourceName = "jira"; // A2/A3 readers always label themselves; required so the timeout fallback can name the entry
    const bundle = await runSourceReads([slow], { now: new Date(), wholeRunMs: 200, perSourceMs: 100 });
    expect(bundle.sources.jira?.read).toBe("failed");
  });
});
