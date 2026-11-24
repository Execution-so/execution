import { describe, it, expect } from "vitest";
import { agentActions } from "@shared/schema";

describe("agentActions.messageId column", () => {
  it("is declared on the agentActions table as message_id", () => {
    expect(agentActions.messageId).toBeDefined();
    expect((agentActions.messageId as any).name).toBe("message_id");
  });
});
