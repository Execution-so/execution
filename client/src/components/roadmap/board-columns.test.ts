import { describe, it, expect } from "vitest";
import {
  addDays,
  boardCardCount,
  cardOrder,
  daysBetween,
  effectiveStatuses,
  isOverdue,
  kanbanColumns,
  nnlColumnOf,
  nnlColumns,
  nnlDropDates,
  todayLocal,
} from "./board-columns";

const T = "2026-11-25";

describe("board-columns", () => {
  it("addDays crosses month and year ends and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays(T, 90)).toBe("2027-02-23");
  });
  it("todayLocal uses the local calendar date", () => {
    expect(todayLocal(new Date(2026, 10, 25, 23, 59))).toBe(T);
  });
  it("places by start date, boundaries inclusive as the spec says", () => {
    expect(nnlColumnOf({ status: "not_started", startDate: T }, T)).toBe("now");
    expect(nnlColumnOf({ status: "not_started", startDate: "2026-11-26" }, T)).toBe("next");
    expect(nnlColumnOf({ status: "not_started", startDate: "2027-02-23" }, T)).toBe("next");
    expect(nnlColumnOf({ status: "not_started", startDate: "2027-02-24" }, T)).toBe("later");
    expect(nnlColumnOf({ status: "completed", startDate: T }, T)).toBe("done");
  });
  it("every drop lands in the column it was dropped on and keeps the length", () => {
    const cases = [
      [{ startDate: "2027-05-01", endDate: "2027-05-11" }, "later", "now", T],
      [{ startDate: "2026-12-01", endDate: "2026-12-11" }, "next", "now", T],
      [{ startDate: "2026-10-01", endDate: "2026-10-11" }, "now", "next", addDays(T, 1)],
      [{ startDate: "2027-05-01", endDate: "2027-05-11" }, "later", "next", addDays(T, 90)],
      [{ startDate: "2026-10-01", endDate: "2026-10-11" }, "now", "later", addDays(T, 91)],
      [{ startDate: "2026-12-01", endDate: "2026-12-01" }, "next", "later", addDays(T, 91)],
    ] as const;
    for (const [i, from, to, expected] of cases) {
      const d = nnlDropDates(i, from, to, T);
      expect(d.startDate).toBe(expected);
      expect(nnlColumnOf({ status: "in_progress", startDate: d.startDate }, T)).toBe(to);
      expect(daysBetween(d.startDate, d.endDate)).toBe(daysBetween(i.startDate, i.endDate));
    }
  });
  it("overdue is unfinished work past its end", () => {
    expect(isOverdue({ status: "in_progress", endDate: "2026-11-24" }, T)).toBe(true);
    expect(isOverdue({ status: "completed", endDate: "2026-11-24" }, T)).toBe(false);
    expect(isOverdue({ status: "in_progress", endDate: T }, T)).toBe(false);
  });
  it("boardCardCount counts only cards in visible columns", () => {
    const items = [
      { status: "in_progress", startDate: T },
      { status: "cancelled", startDate: T },
      { status: "completed", startDate: T },
    ];
    expect(boardCardCount("kanban", items, undefined, T)).toBe(2);
    expect(boardCardCount("now_next_later", items, undefined, T)).toBe(1);
    expect(boardCardCount("now_next_later", items, ["in_progress", "completed"], T)).toBe(2);
  });
  it("kanban and nnl columns follow the status filter", () => {
    expect(kanbanColumns(undefined)).toEqual(["not_started", "in_progress", "blocked", "completed"]);
    expect(kanbanColumns(["cancelled", "blocked"])).toEqual(["blocked", "cancelled"]);
    expect(kanbanColumns([])).toEqual([]);
    expect(nnlColumns(undefined)).toEqual(["now", "next", "later"]);
    expect(nnlColumns(["in_progress", "completed"])).toEqual(["now", "next", "later", "done"]);
  });
  it("finished columns show the newest end date first", () => {
    const a = { title: "A", startDate: "2026-10-01", endDate: "2026-11-01" };
    const b = { title: "B", startDate: "2026-10-01", endDate: "2026-11-20" };
    expect([a, b].sort(cardOrder("completed")).map((x) => x.title)).toEqual(["B", "A"]);
    expect([a, b].sort(cardOrder("done")).map((x) => x.title)).toEqual(["B", "A"]);
    expect([b, a].sort(cardOrder("in_progress")).map((x) => x.title)).toEqual(["A", "B"]);
  });
  it("effectiveStatuses gives what the board really shows", () => {
    expect(effectiveStatuses("kanban", undefined)).toEqual(["not_started", "in_progress", "blocked", "completed"]);
    expect(effectiveStatuses("now_next_later", undefined)).toEqual(["not_started", "in_progress", "blocked"]);
    expect(effectiveStatuses("kanban", ["blocked"])).toEqual(["blocked"]);
  });
});
