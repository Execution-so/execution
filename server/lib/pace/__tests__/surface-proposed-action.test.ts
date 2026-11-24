import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  getAgentAction: vi.fn(),
}));

import { surfaceProposedAction } from "../surface-proposed-action";
import * as storage from "../../../storage";

describe("surfaceProposedAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("pushes proposedAction and 📋 summary for status='proposed'", async () => {
    (storage.getAgentAction as any).mockResolvedValue({ id: "aa_1", actionType: "jira_create_issues" });
    const createdResults: any[] = [];
    const summaryLines: string[] = [];
    await surfaceProposedAction(
      { status: "proposed", agentActionId: "aa_1", summary: "Proposed 3 Jira issues in PROD." },
      createdResults,
      summaryLines,
    );
    expect(createdResults).toEqual([{ proposedAction: { id: "aa_1", actionType: "jira_create_issues" } }]);
    expect(summaryLines).toEqual([
      "📋 **Action proposed:** Proposed 3 Jira issues in PROD. — approve or reject in the card below.",
    ]);
  });

  it("pushes ⚠️ summary only for status='unavailable'", async () => {
    const createdResults: any[] = [];
    const summaryLines: string[] = [];
    await surfaceProposedAction(
      { status: "unavailable", summary: "Jira is not connected to this workspace." },
      createdResults,
      summaryLines,
    );
    expect(createdResults).toEqual([]);
    expect(summaryLines).toEqual(["⚠️ Jira is not connected to this workspace."]);
    expect(storage.getAgentAction).not.toHaveBeenCalled();
  });

  it("skips push when getAgentAction returns null but still adds summary", async () => {
    (storage.getAgentAction as any).mockResolvedValue(null);
    const createdResults: any[] = [];
    const summaryLines: string[] = [];
    await surfaceProposedAction(
      { status: "proposed", agentActionId: "missing", summary: "Proposed X." },
      createdResults,
      summaryLines,
    );
    expect(createdResults).toEqual([]);
    expect(summaryLines).toHaveLength(1);
  });
});
