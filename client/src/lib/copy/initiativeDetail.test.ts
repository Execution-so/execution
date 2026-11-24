import { describe, it, expect } from "vitest";
import { initiativeDetailCopy } from "./initiativeDetail";

describe("initiativeDetailCopy", () => {
  it("exposes section labels", () => {
    expect(initiativeDetailCopy.sections.kr).toBe("KR ALIGNMENT");
    expect(initiativeDetailCopy.sections.linkedWork).toBe("LINKED WORK");
    expect(initiativeDetailCopy.sections.people).toBe("PEOPLE");
    expect(initiativeDetailCopy.sections.settings).toBe("SETTINGS");
  });

  it("exposes Pace-voiced empty states", () => {
    expect(initiativeDetailCopy.empty.commentsPlaceholder).toMatch(/weigh in/i);
    expect(initiativeDetailCopy.empty.linkedWork).toMatch(/Jira|Linear|GitHub/);
    expect(initiativeDetailCopy.empty.assignees).toMatch(/owner is the only/i);
  });

  it("exposes blocker textarea label + max length", () => {
    expect(initiativeDetailCopy.blocker.label).toMatch(/why is this blocked/i);
    expect(initiativeDetailCopy.blocker.maxLength).toBe(280);
  });
});
