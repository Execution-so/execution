import { describe, it, expect } from "vitest";
import {
  formatTaskKey,
  parseTaskKey,
  suggestTaskKey,
  createTaskSchema,
  updateTaskSchema,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from "./tasks";

describe("task keys", () => {
  it("formats", () => expect(formatTaskKey("ENG", 41)).toBe("ENG-41"));
  it("parses case-insensitively and rejects bad keys", () => {
    expect(parseTaskKey("eng-41")).toEqual({ teamKey: "ENG", number: 41 });
    expect(parseTaskKey("ENG41")).toBeNull();
    expect(parseTaskKey("TOOLONG-1")).toBeNull();
    expect(parseTaskKey("ENG-0")).toBeNull();
  });
  it("suggests keys", () => {
    expect(suggestTaskKey("Engineering", new Set())).toBe("ENGIN");
    expect(suggestTaskKey("Product Design", new Set())).toBe("PD");
    expect(suggestTaskKey("Engineering", new Set(["ENGIN"]))).toBe("ENGIA");
    expect(suggestTaskKey("123", new Set())).toBe("T");
  });
  it("returns null when every variant is taken", () => {
    const taken = new Set(Array.from({ length: 26 }, (_, i) => "ENGI" + String.fromCharCode(65 + i)));
    taken.add("ENGIN");
    expect(suggestTaskKey("Engineering", taken)).toBeNull();
  });
});

describe("task schemas", () => {
  it("rejects teamId on update and empty title on create", () => {
    expect(updateTaskSchema.safeParse({ teamId: "x" }).success).toBe(false);
    expect(createTaskSchema.safeParse({ teamId: "x", title: "" }).success).toBe(false);
  });
  it("accepts a minimal create and a date", () => {
    expect(createTaskSchema.safeParse({ teamId: "x", title: "a", dueDate: "2026-11-30" }).success).toBe(true);
    expect(createTaskSchema.safeParse({ teamId: "x", title: "a", dueDate: "30/11" }).success).toBe(false);
  });
  it("orders priorities urgent first", () => {
    expect(TASK_PRIORITIES[0]).toBe("urgent");
    expect(TASK_STATUSES).toContain("todo");
  });
});
