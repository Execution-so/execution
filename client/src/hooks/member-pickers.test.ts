import { describe, it, expect } from "vitest";
import { assigneeOptions, peopleOnly, type WorkspaceMemberDto } from "./use-api";

const m = (userId: string, kind: "person" | "agent", status = "active"): WorkspaceMemberDto => ({
  userId, email: `${userId}@x.test`, fullName: userId, avatarUrl: null, role: "editor", kind, status,
});
const ana = m("Ana", "person");
const claude = m("Claude", "agent");
const gone = m("Gone", "agent", "suspended");

// protects=spec D5 and Sohaib 2026-12-02; fails_when=new work goes to a removed agent, or an agent is offered as an owner
describe("member pickers", () => {
  it("offers active agents tagged, keeps a removed one only where it already is", () => {
    expect(assigneeOptions([ana, claude, gone])).toEqual([
      { id: "Ana", label: "Ana" },
      { id: "Claude", label: "Claude (Agent)" },
    ]);
    expect(assigneeOptions([ana, gone], ["Gone"]).map((o) => o.id)).toEqual(["Ana", "Gone"]);
  });

  it("leaves agents out of owner pickers", () => {
    expect(peopleOnly([ana, claude, gone])).toEqual([ana]);
  });
});
