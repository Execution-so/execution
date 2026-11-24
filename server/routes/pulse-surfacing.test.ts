import { describe, it, expect, vi, beforeEach } from "vitest";
const getAgentActionMock = vi.fn();
vi.mock("../storage", () => ({ getAgentAction: (...a: any[]) => getAgentActionMock(...a) }));
import { surfaceProposedAction, isExternalToolSentinel } from "../lib/pace/surface-proposed-action";

beforeEach(() => getAgentActionMock.mockReset());

describe("generic proposal surfacing (Codex #5)", () => {
  it("detects proposed + unavailable sentinels, rejects non-sentinels", () => {
    expect(isExternalToolSentinel({ status: "proposed", agentActionId: "a", summary: "s" })).toBe(true);
    expect(isExternalToolSentinel({ status: "unavailable", summary: "s" })).toBe(true);
    expect(isExternalToolSentinel({ status: "ok", data: {} })).toBe(false);     // read result — not a card
    expect(isExternalToolSentinel({ foo: 1 })).toBe(false);
    expect(isExternalToolSentinel(null)).toBe(false);
    expect(isExternalToolSentinel({ status: "proposed" })).toBe(false);          // missing agentActionId
  });

  it("a dynamic composio write sentinel pushes a proposedAction (regression: was dropped)", async () => {
    getAgentActionMock.mockResolvedValue({ id: "aa_1", actionType: "composio_execute" });
    const created: any[] = []; const lines: string[] = [];
    await surfaceProposedAction({ status: "proposed", agentActionId: "aa_1", summary: "Create deal in hubspot" }, created, lines);
    expect(created).toEqual([{ proposedAction: { id: "aa_1", actionType: "composio_execute" } }]);
  });
});
