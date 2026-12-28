import { describe, it, expect } from "vitest";
import {
  lastEvent,
  latestDelivery,
  impact,
  outcomeTrend,
  paceBrief,
  planningSummary,
  reviewFacts,
  type RoadmapReview,
  type Outcome,
} from "./roadmap-review";
const node = (id: string, startDate: string, endDate: string, status = "in_progress") => ({
  id,
  title: id,
  startDate,
  endDate,
  status,
  source: null,
  link: null,
  sync: null,
});
const edge = (fromInitiativeId: string, toInitiativeId: string) => ({ fromInitiativeId, toInitiativeId });
const work = [
  node("A", "2028-02-25", "2028-02-28"),
  node("B", "2028-03-01", "2028-03-03"),
  node("C", "2028-02-28", "2028-03-04"),
  node("D", "2028-03-04", "2028-03-05"),
];
const edges = [edge("A", "B"), edge("A", "C"), edge("B", "D"), edge("C", "D")];
const goal: Outcome = {
  id: "g",
  title: "Wait time",
  unit: "days",
  baseline: "6",
  current: "4",
  target: "2",
  source: "manual",
  initiativeIds: ["A"],
  planId: "p",
  measurements: [],
};
describe("delay preview", () => {
  it("absorbs slack across leap day and takes the longest incoming path once", () => {
    const result = impact(work, edges, "A", "2028-03-03");
    expect(result.affected.map((r) => [r.item.id, r.days, r.direct, r.projectedEnd])).toEqual([
      ["B", 2, true, "2028-03-05"],
      ["C", 4, true, "2028-03-08"],
      ["D", 4, false, "2028-03-09"],
    ]);
    expect(work[3].endDate).toBe("2028-03-05");
  });
  it("ignores cancelled and finished links, exposes upstream work and tolerates legacy cycles", () => {
    const done = [
      ...work,
      node("X", "2028-02-21", "2028-02-24", "completed"),
      node("Y", "2028-02-21", "2028-02-24", "cancelled"),
    ];
    expect(
      impact(done, [...edges, edge("X", "B"), edge("Y", "B")], "B", "2028-03-04").waiting.map((i) => i.id),
    ).toEqual(["A"]);
    expect(impact(done, [...edges, edge("D", "A")], "A", "2028-03-09").cycle).toBe(true);
    expect(impact(work, edges, "A", work[0].endDate).affected.every((r) => r.days === 0)).toBe(true);
  });
  it("flags existing overlaps but projects only additional days", () => {
    const input = {
      work: [work[1]],
      neighbors: [work[2]],
      edges: [edge("C", "B")],
      tasks: [],
      pulls: [],
      outcomes: [goal],
      asOf: "",
      changes: [],
      moreHistory: false,
    };
    expect(reviewFacts(input, "2028-02-24").conflicts).toHaveLength(1);
    expect(impact(work, input.edges, "C", "2028-03-05").affected[0].days).toBe(1);
  });
});
describe("outcome and briefing evidence", () => {
  it.each([
    ["4", "Toward target"],
    ["7", "Away from target"],
    ["2", "Target reached"],
    ["0", "Target reached"],
    [null, "No measurement"],
  ])("handles falling goals at %s", (current, label) => expect(outcomeTrend({ ...goal, current })).toBe(label));
  it("does not assume a zero baseline, an increasing target or an unmeasured success", () => {
    expect(outcomeTrend({ ...goal, baseline: null })).toBe("No baseline");
    expect(outcomeTrend({ ...goal, target: null })).toBe("No target");
    expect(outcomeTrend({ ...goal, target: "10", current: "8" })).toBe("Toward target");
    expect(outcomeTrend({ ...goal, target: "6" })).toBe("Off target");
  });
  it("separates goal-only merges and excludes private fields from the message", () => {
    const pr = {
      repo: "org/example",
      number: 1,
      title: "private PR title",
      taskId: null,
      goalId: "g",
      mergedAt: "2028-03-02",
      activity: "",
      state: "merged",
    };
    const data: RoadmapReview = {
      work: work.map((i) => ({ ...i, link: "https://private.example" })),
      neighbors: [],
      edges,
      tasks: [],
      pulls: [
        pr,
        { ...pr, number: 2, taskId: "task" },
        { ...pr, number: 3, taskId: "task", state: "open", mergedAt: null },
        { ...pr, number: 4, state: "open", mergedAt: null },
      ],
      outcomes: [goal],
      asOf: "",
      changes: [
        {
          id: "secret",
          at: "2028-02-28",
          actor: "secret",
          subject: "A",
          action: "Moved priority",
          detail: "Next → Now",
        },
      ],
      moreHistory: false,
    };
    expect(reviewFacts(data, "2028-03-01").merged).toBe(1);
    expect(lastEvent(goal, latestDelivery(data))).toBeNull();
    data.tasks.push({
      id: "task",
      initiativeId: "A",
      status: "done",
      title: "Ship it",
      key: "ENG-1",
      completedAt: "2028-03-01",
    });
    const events = latestDelivery(data);
    expect(lastEvent(goal, events)).toEqual({ at: "2028-03-02", measured: false });
    expect(lastEvent({ ...goal, measurements: [{ at: "2028-03-03", value: "4" }] }, events)?.measured).toBe(true);
    expect(
      paceBrief(
        {
          ...data,
          work: Array(1000).fill(work[0]),
          outcomes: Array(1000).fill(goal),
          changes: Array(100).fill(data.changes[0]),
        },
        "2028-03-01",
        90,
        "Team",
        planningSummary(
          Array(50).fill({ id: "plan", kind: "idea", horizon: "Next", title: "x".repeat(500) }),
          [],
          "2028-03-01",
        ),
      ).length,
    ).toBeLessThan(8000);
    const prompt = paceBrief(data, "2028-03-01", 7);
    expect(prompt).toContain("org/example#2");
    expect(prompt).toContain("Open task-linked pull requests 1 · Key Result only pull requests 2 (context only) · 1 open, 1 merged, 0 closed");
    const mixed = paceBrief({ ...data, pulls: data.pulls.slice(0, 2) }, "2028-03-04", 7);
    expect(mixed).toContain("Task-linked merges 1");
    expect(mixed).toContain("Key Result only pull requests 1 (context only) · 0 open, 1 merged, 0 closed");
    expect(mixed).not.toContain("org/example#1");
    expect(prompt).toContain("Task-linked merges 1");
    expect(prompt).not.toMatch(/secret|private|example#1/);
    expect(prompt).toContain("Toward target");
    expect(prompt).toContain("No shared check-ins");
    const measured = paceBrief({
      ...data, changes: [],
      outcomes: [{ ...goal, measurements: [
        { at: "2028-03-03T08:42:00.000Z", value: "4" }, { at: "2028-02-26", value: "5" },
      ] }],
    }, "2028-03-04", 7);
    expect(measured).toContain("0 events");
    expect(measured).toContain("History covers recorded roadmap edits only");
    expect(measured).toContain("Latest shared check-in 2028-03-03 08:42 UTC");
    expect(measured).not.toMatch(/2028-02-26|No check-in since|No shared check-ins/);
    expect(measured).toContain("Task-linked merges 1");
    expect(measured).toContain("org/example#2");
    expect(measured).not.toContain("org/example#1");
    const earlier = paceBrief({
      ...data, outcomes: [{ ...goal, measurements: [{ at: "2028-02-26", value: "5" }] }],
    }, "2028-03-04", 7);
    expect(earlier).toContain("Latest shared check-in 2028-02-26 · No check-in since latest task completion or merge");
  });
});

describe("planning snapshots for Pace", () => {
  const today = "2028-03-01";
  const idea = {
    id: "private-id",
    kind: "idea",
    title: "Check release notes",
    horizon: "Now",
    reason: "private reason",
  } as const;
  const date = { id: "private-date", kind: "milestone", title: "Demo", date: "2028-03-08", reason: "private" } as const;
  const change = {
    id: "private-event",
    at: today,
    actor: "private actor",
    planningItemId: idea.id,
    action: "Edited plan",
    subject: "Verify checklist → Check release notes",
    detail: "Now #1",
  };
  const empty: RoadmapReview = {
    work: [],
    neighbors: [],
    edges: [],
    tasks: [],
    pulls: [],
    outcomes: [],
    changes: [],
    moreHistory: false,
    asOf: today,
  };
  it("ties moves and a rename to one current idea and keeps the milestone distinct", () => {
    const changes = [
      change,
      { ...change, planningItemId: date.id, action: "Added to plan", subject: date.title, detail: date.date },
      { ...change, action: "Moved priority", subject: "Verify checklist", detail: "Next #1 → Now #1" },
      { ...change, action: "Added to plan", subject: "Verify checklist", detail: "Next #1" },
    ];
    const prompt = paceBrief({ ...empty, changes }, today, 30, "Planning", planningSummary([idea, date], [], today));
    expect(prompt).toContain("built-in Execution.so Roadmap");
    expect(prompt).toContain("Unscheduled ideas 1 · Milestones 1 (1 upcoming)");
    expect(prompt).not.toContain("The current planning board is empty");
    expect(prompt).toContain("Initiatives · total 0");
    expect(prompt).toContain("P1 · Now #1 · unscheduled idea · Check release notes");
    expect(prompt).toContain("P2 · Milestone · 2028-03-08 · Demo");
    expect(prompt).toContain("History · last 30 days · 4 events, newest first");
    expect(prompt).toContain("P1 · Edited plan · Verify checklist → Check release notes");
    expect(prompt).toContain("P1 · Moved priority");
    expect(prompt).toContain("P2 · Added to plan · Demo");
    expect(prompt).not.toContain("private");
  });
  it("retains the audit time zone without inventing a time for date-only events", () => {
    const changes = [{ ...change, at: "2028-02-29T23:54:16.741Z" }, change];
    const prompt = paceBrief({ ...empty, changes }, today, 7, "Planning", planningSummary([idea], [], today));
    expect(prompt).toContain("2028-02-29 23:54 UTC · P1 · Edited plan");
    expect(prompt).toContain("2028-03-01 · P1 · Edited plan");
    expect(prompt).toContain("Never guess a local time of day");
    expect(prompt).not.toContain("private");
  });
  it("keeps former items out of an empty board and unrelated views", () => {
    const data = { ...empty, changes: [{ ...change, action: "Removed from plan" }] };
    const prompt = paceBrief(data, today, 7, "Planning", planningSummary([], [], today));
    expect(prompt).toContain("Unscheduled ideas 0 · Milestones 0");
    expect(prompt).toContain("Former item 1 · Removed from plan");
    expect(prompt).toContain("The current planning board is empty");
    expect(prompt).toContain("exact action labels and dates");
    expect(prompt).toContain("1 event, newest first");
    expect(paceBrief(data, today, 7)).not.toMatch(/Unscheduled ideas|Former item|private/);
  });
  it("counts duplicates and past milestones beyond samples and uses the current linked title", () => {
    const items = [
      { ...idea, initiativeId: "A", title: "Old title" },
      ...[1, 2, 3].map((n) => ({ ...idea, id: String(n) })),
      { ...date, date: "2027-01-01" },
      ...[1, 2, 3, 4].map((n) => ({ ...date, id: "m" + n })),
    ];
    const prompt = paceBrief({ ...empty, work }, today, 90, "Board", planningSummary(items, work, today));
    expect(prompt).toContain("Now 4 (3 unscheduled)");
    expect(prompt).toContain("Milestones 5 (4 upcoming)");
    expect(prompt.match(/ · Milestone · /g)).toHaveLength(3);
    expect(prompt).toContain("P1 · Now #1 · ranked initiative · A");
    expect(prompt).toContain("P1 · Initiative · A");
    expect(prompt).not.toMatch(/Old title|2027-01-01|Now #3/);
  });
});
