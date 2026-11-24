import { describe, it, expect } from "vitest";
import { mergeAndRank, type UpcomingItemRow } from "./merge-and-rank";

const m = (id: string, days: number): UpcomingItemRow => ({
  id, type: "milestone", title: `M-${id}`, dueAt: new Date(2026, 4, 13 + days),
  teamLabel: null, href: `/initiatives/${id}`,
});
const c = (id: string, days: number): UpcomingItemRow => ({
  id, type: "check-in", title: `C-${id}`, dueAt: new Date(2026, 4, 13 + days),
  teamLabel: null, href: `/plans/p?kr=${id}`,
});
const r = (id: string, days: number): UpcomingItemRow => ({
  id, type: "review", title: `R-${id}`, dueAt: new Date(2026, 4, 13 + days),
  teamLabel: null, href: `/plans/${id}`,
});

describe("mergeAndRank", () => {
  it("returns [] when all three lists are empty", () => {
    expect(mergeAndRank([], [], [])).toEqual([]);
  });

  it("returns 6 sorted ASC when only one source has 10 items", () => {
    const ms = Array.from({ length: 10 }, (_, i) => m(`m${i}`, i + 1));
    const out = mergeAndRank(ms, [], []);
    expect(out).toHaveLength(6);
    expect(out.map(x => x.id)).toEqual(["m0","m1","m2","m3","m4","m5"]);
  });

  it("honors 3/2/1 quotas with 5/3/2 input", () => {
    const ms = [m("m0",1), m("m1",2), m("m2",3), m("m3",4), m("m4",5)];
    const cs = [c("c0",1), c("c1",2), c("c2",3)];
    const rs = [r("r0",1), r("r1",2)];
    const out = mergeAndRank(ms, cs, rs);
    expect(out).toHaveLength(6);
    expect(out.filter(x => x.type === "milestone")).toHaveLength(3);
    expect(out.filter(x => x.type === "check-in")).toHaveLength(2);
    expect(out.filter(x => x.type === "review")).toHaveLength(1);
  });

  it("shrinks gracefully when fewer than 6 items exist", () => {
    expect(mergeAndRank([m("m0",1), m("m1",2)], [c("c0",3)], [])).toHaveLength(3);
  });

  it("uses fillers from underused-quota pools to reach cap of 6", () => {
    // 1 milestone + 5 check-ins + 5 reviews. Reserved = 1+2+1 = 4. Slack=2.
    // Fillers come from the leftover check-in + review pools, soonest first.
    const out = mergeAndRank(
      [m("m0", 1)],
      Array.from({ length: 5 }, (_, i) => c(`c${i}`, i + 1)),
      Array.from({ length: 5 }, (_, i) => r(`r${i}`, i + 1)),
    );
    expect(out).toHaveLength(6);
  });

  it("enforces cap of 6 with 100/100/100 input", () => {
    const ms = Array.from({ length: 100 }, (_, i) => m(`m${i}`, 1));
    const cs = Array.from({ length: 100 }, (_, i) => c(`c${i}`, 1));
    const rs = Array.from({ length: 100 }, (_, i) => r(`r${i}`, 1));
    const out = mergeAndRank(ms, cs, rs);
    expect(out).toHaveLength(6);
  });

  it("uses stable insertion-order tiebreak on same-day items", () => {
    // All three dated the same day. Milestone should appear first.
    const out = mergeAndRank([m("m0",1)], [c("c0",1)], [r("r0",1)]);
    expect(out.map(x => x.type)).toEqual(["milestone", "check-in", "review"]);
  });
});
