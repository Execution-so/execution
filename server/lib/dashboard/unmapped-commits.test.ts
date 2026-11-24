import { describe, it, expect } from "vitest";
import { filterUnmappedCommits, type CommitEvent, type MappingEntry } from "./unmapped-commits";

const evt = (repo: string, branch: string | null, id = "e1"): CommitEvent => ({
  id,
  repo,
  branch,
  sha: null,
  message: "x",
  authorLogin: null,
  authorAvatarUrl: null,
  commitUrl: null,
  createdAt: new Date("2026-04-15T00:00:00Z").toISOString(),
});

describe("filterUnmappedCommits", () => {
  it("returns all commits when there are no active mappings", () => {
    const out = filterUnmappedCommits([evt("org/a", "main")], []);
    expect(out).toHaveLength(1);
  });

  it("treats a wildcard branch mapping (null) as matching any branch", () => {
    const mappings: MappingEntry[] = [{ repo: "org/a", branchPattern: null }];
    expect(filterUnmappedCommits([evt("org/a", "main")], mappings)).toHaveLength(0);
    expect(filterUnmappedCommits([evt("org/a", "feature/x")], mappings)).toHaveLength(0);
  });

  it("matches exact branch pattern", () => {
    const mappings: MappingEntry[] = [{ repo: "org/a", branchPattern: "main" }];
    expect(filterUnmappedCommits([evt("org/a", "main")], mappings)).toHaveLength(0);
    expect(filterUnmappedCommits([evt("org/a", "feature/x")], mappings)).toHaveLength(1);
  });

  it("returns commits whose repo has no mapping", () => {
    const mappings: MappingEntry[] = [{ repo: "org/a", branchPattern: null }];
    expect(filterUnmappedCommits([evt("org/b", "main")], mappings)).toHaveLength(1);
  });

  it("preserves input order", () => {
    const a = evt("org/a", "main", "a");
    const b = evt("org/b", "main", "b");
    const c = evt("org/c", "main", "c");
    const out = filterUnmappedCommits([a, b, c], []);
    expect(out.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});
