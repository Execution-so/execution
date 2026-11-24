import { describe, it, expect } from "vitest";
import { renderMemoryContext, MEMORY_CONTEXT_MAX_CHARS } from "./context";

const mem = (content: string, kind = "fact", scopeKind = "workspace", id = "ab12cd34-0000-4000-8000-000000000000") => ({ id, content, kind, scopeKind });
const know = (integrationType: string, knowledgeKey: string, knowledgeValue: string) => ({ integrationType, knowledgeKey, knowledgeValue });

describe("renderMemoryContext", () => {
  it("returns an empty string when there is nothing to remember", () => {
    expect(renderMemoryContext({ memories: [], knowledge: [] })).toBe("");
  });

  it("renders one line per memory, kind and scope first, newest order preserved", () => {
    const out = renderMemoryContext({
      memories: [mem("We call the mobile team the iOS Squad", "fact"), mem("Sohaib prefers short answers", "preference", "user")],
      knowledge: [],
    });
    expect(out.split("\n")).toEqual([
      "- [ab12cd34] (fact, workspace) We call the mobile team the iOS Squad",
      "- [ab12cd34] (preference, user) Sohaib prefers short answers",
    ]);
  });

  it("renders operational knowledge as integration: key: value after the memories", () => {
    const out = renderMemoryContext({
      memories: [mem("A")],
      knowledge: [know("linear", "default_team", "Growth"), know("jira", "sprint_length_days", "14")],
    });
    expect(out).toBe("- [ab12cd34] (fact, workspace) A\n- linear: default_team: Growth\n- jira: sprint_length_days: 14");
  });

  it("collapses newlines inside a memory so one memory stays one line", () => {
    const out = renderMemoryContext({ memories: [mem("line one\nline two")], knowledge: [] });
    expect(out).toBe("- [ab12cd34] (fact, workspace) line one line two");
  });

  it("stops adding lines past the character cap and never cuts a line in half", () => {
    const long = mem("x".repeat(200));
    const out = renderMemoryContext({ memories: Array.from({ length: 20 }, () => long), knowledge: [] });
    expect(out.length).toBeLessThanOrEqual(MEMORY_CONTEXT_MAX_CHARS);
    for (const line of out.split("\n")) expect(line).toBe("- [ab12cd34] (fact, workspace) " + "x".repeat(200));
    expect(out.split("\n").length).toBeLessThan(20);
  });

  it("renders the first 8 characters of the id so Pace can name a memory in note_memory.replaces", () => {
    const out = renderMemoryContext({ memories: [mem("A", "fact", "workspace", "deadbeef-1111-4222-8333-444444444444")], knowledge: [] });
    expect(out).toBe("- [deadbeef] (fact, workspace) A");
  });

  // F2 (2026-10-14): Acme holds 18 Notion rows; the block showed 5 and Pace
  // listed 5. The marker tells Pace the list is partial and which tool reads it all.
  describe("knowledge omission markers", () => {
    const notion = (n: number) => Array.from({ length: n }, (_, i) => know("notion", `database_${i}`, `DB ${i}`));
    const marker = (n: number, t: string) =>
      `- (${n} more ${t} items saved: call recall_integration_knowledge with integrationType "${t}" for the full list)`;

    it("appends one marker per integration with more rows saved than rendered", () => {
      const out = renderMemoryContext({ memories: [], knowledge: notion(3), knowledgeTotals: { notion: 18 } });
      expect(out.split("\n")).toHaveLength(4);
      expect(out.split("\n")[3]).toBe(marker(15, "notion"));
    });

    it("adds no marker when every saved row is rendered", () => {
      const out = renderMemoryContext({ memories: [], knowledge: notion(3), knowledgeTotals: { notion: 3 } });
      expect(out).not.toContain("more notion items");
    });

    it("keeps the marker when the cap is full, outside the character budget", () => {
      const long = mem("x".repeat(200));
      const out = renderMemoryContext({
        memories: Array.from({ length: 20 }, () => long),
        knowledge: notion(3),
        knowledgeTotals: { notion: 18, posthog: 2 },
      });
      const lines = out.split("\n");
      expect(lines.slice(-2)).toEqual([marker(18, "notion"), marker(2, "posthog")]);
      expect(lines.slice(0, -2).join("\n").length).toBeLessThanOrEqual(MEMORY_CONTEXT_MAX_CHARS);
    });
  });
});
