import { describe, expect, it } from "vitest";
import { canMoveRows, createPrefill, keyResultChoices, rowKeyAtPoint, rowMovePayload, undoExpected, undoPayload } from "@/components/roadmap/row-actions";
import type { KeyResultWithContext } from "@/hooks/use-api";

describe("createPrefill", () => {
  it.each([
    ["key_result", { keyResultId: "k" }],
    ["team", { teamId: "k" }],
    ["owner", { ownerId: "k" }],
    ["status", { status: "blocked" }],
    ["objective", { objectiveId: "k" }],
    ["plan", { planId: "k" }],
    ["none", {}],
  ] as const)("%s", (groupBy, expected) => {
    const key = groupBy === "status" ? "blocked" : "k";
    const want = groupBy === "status" ? { status: "blocked" } : expected;
    expect(createPrefill({ groupBy, key })).toEqual(want);
  });
});

describe("keyResultChoices", () => {
  const kr = (id: string, objectiveId: string, planId: string) =>
    ({ id, objectiveId, planId }) as KeyResultWithContext;
  const all = [kr("a", "o1", "p1"), kr("b", "o2", "p1"), kr("c", "o3", "p2")];
  it("limits by objective", () => {
    expect(keyResultChoices({ objectiveId: "o1" }, all).map((k) => k.id)).toEqual(["a"]);
  });
  it("limits by plan", () => {
    expect(keyResultChoices({ planId: "p1" }, all).map((k) => k.id)).toEqual(["a", "b"]);
  });
  it("returns all with no prefill", () => {
    expect(keyResultChoices({}, all)).toEqual(all);
  });
});

const GROUPINGS = ["key_result", "objective", "plan", "team", "owner", "status", "none"] as const;
const row = (groupBy: (typeof GROUPINGS)[number], key: string) => ({ groupBy, key }) as never;

describe("canMoveRows", () => {
  it.each(GROUPINGS)("%s", (g) => {
    expect(canMoveRows(g)).toBe(["key_result", "team", "owner", "status"].includes(g));
  });
});

describe("rowMovePayload", () => {
  it.each([
    ["key_result", { keyResultId: "b" }],
    ["team", { teamId: "b" }],
    ["owner", { ownerId: "b" }],
    ["status", { status: "b" }],
  ] as const)("%s", (g, want) => {
    expect(rowMovePayload(g, row(g, "a"), row(g, "b"))).toEqual(want);
  });
  it("is null for the same row", () => {
    expect(rowMovePayload("team", row("team", "a"), row("team", "a"))).toBeNull();
  });
  it.each(["objective", "plan", "none"] as const)("is null for %s", (g) => {
    expect(rowMovePayload(g, row(g, "a"), row(g, "b"))).toBeNull();
  });
});

const BEFORE = { keyResultId: "kr1", teamId: "t1", ownerId: "u1", status: "in_progress", progressPercentage: 40, startDate: "2026-01-01", endDate: "2026-02-01" } as const;

describe("undoPayload", () => {
  it("restores progress after a move into completed", () => {
    expect(undoPayload(BEFORE, { status: "completed" })).toEqual({ status: "in_progress", progressPercentage: 40 });
  });
  it("leaves progress out for other status moves", () => {
    expect(undoPayload(BEFORE, { status: "blocked" })).toEqual({ status: "in_progress" });
  });
  it("restores the progress the request sent, and adds none when it was already completed", () => {
    expect(undoPayload(BEFORE, { status: "completed", progressPercentage: 90 })).toEqual({ status: "in_progress", progressPercentage: 40 });
    expect(undoPayload({ ...BEFORE, status: "completed" }, { status: "completed" })).toEqual({ status: "completed" });
  });
  it("restores each other key", () => {
    expect(undoPayload(BEFORE, { keyResultId: "kr2", teamId: "t2", ownerId: "u2" })).toEqual({ keyResultId: "kr1", teamId: "t1", ownerId: "u1" });
    expect(undoPayload(BEFORE, { startDate: "x", endDate: "y" })).toEqual({ startDate: "2026-01-01", endDate: "2026-02-01" });
  });
});

describe("undoExpected", () => {
  it("holds a key for every key of the undo payload, progress included", () => {
    const undo = { status: "in_progress", progressPercentage: 40, keyResultId: "kr1" } as const;
    const after = { status: "completed", progressPercentage: "100.00", keyResultId: "kr2" } as never;
    expect(undoExpected(undo, after)).toEqual({ status: "completed", progressPercentage: 100, keyResultId: "kr2" });
  });
});

describe("rowKeyAtPoint", () => {
  const rows = [{ key: "a", top: 0, bottom: 60 }, { key: "b", top: 60, bottom: 120 }];
  it("finds the row inside", () => expect(rowKeyAtPoint(30, rows)).toBe("a"));
  it("gives a shared border to the lower row", () => expect(rowKeyAtPoint(60, rows)).toBe("b"));
  it("is null above the first and below the last", () => {
    expect(rowKeyAtPoint(-1, rows)).toBeNull();
    expect(rowKeyAtPoint(120, rows)).toBeNull();
  });
  it("is null over a folded row left out of the list", () => {
    expect(rowKeyAtPoint(30, rows.slice(1))).toBeNull();
  });
});
