import { describe, it, expect } from "vitest";
import {
  pickChatModelRole,
  isRoomSilence,
  isTurnSuperseded,
  privateTurnHistory,
  roomTurnHistory,
  PRIVATE_HISTORY_CHARS,
  PRIVATE_HISTORY_ROWS,
  ROOM_HISTORY_EARLIER,
} from "./chat-turn-policy";

const enforce = (usagePercent: number) => ({ meterMode: "enforce", usagePercent });

describe("pickChatModelRole", () => {
  it.each(["analyze why", "deep dive", "root cause", "generate okr", "generate strategy", "comprehensive analysis"])(
    "keyword %s picks engine",
    (kw) => {
      expect(pickChatModelRole(`Please do a ${kw.toUpperCase()} on churn`, enforce(10))).toBe("engine");
    },
  );

  it("a long message that asks why picks engine", () => {
    expect(pickChatModelRole(`why ${"x".repeat(200)}`, enforce(10))).toBe("engine");
  });

  it("a short why question stays on interface", () => {
    expect(pickChatModelRole("why is this late?", enforce(10))).toBe("interface");
  });

  it("an ordinary message stays on interface", () => {
    expect(pickChatModelRole("what is at risk this week?", enforce(10))).toBe("interface");
  });

  it("80% exactly forces interface", () => {
    expect(pickChatModelRole("deep dive please", enforce(80))).toBe("interface");
  });

  it("79% still allows engine", () => {
    expect(pickChatModelRole("deep dive please", enforce(79))).toBe("engine");
  });

  it("observe mode ignores the budget", () => {
    expect(pickChatModelRole("deep dive please", { meterMode: "observe", usagePercent: 99 })).toBe("engine");
  });

  it("a budget without meterMode is treated as enforce", () => {
    expect(pickChatModelRole("deep dive please", { usagePercent: 95 })).toBe("interface");
  });
});

describe("isRoomSilence", () => {
  it("exact marker", () => expect(isRoomSilence("[PACE_SKIP]")).toBe(true));
  it("leading whitespace", () => expect(isRoomSilence("  \n[PACE_SKIP]")).toBe(true));
  it("marker followed by text", () => expect(isRoomSilence("[PACE_SKIP] they are talking to each other")).toBe(true));
  it("a normal answer", () => expect(isRoomSilence("Here is the plan.")).toBe(false));
  it("marker in the middle is not silence", () => expect(isRoomSilence("I will not say [PACE_SKIP]")).toBe(false));
  it("empty text is not silence", () => expect(isRoomSilence("")).toBe(false));
});

describe("isTurnSuperseded", () => {
  const rows = (...spec: Array<[string, string]>) => spec.map(([id, role]) => ({ id, role }));

  it("private chat: the newest row passes", () => {
    expect(isTurnSuperseded(rows(["q1", "user"], ["a0", "assistant"]), "q1", false)).toBe(false);
  });
  it("private chat: any newer row blocks, even an assistant row", () => {
    expect(isTurnSuperseded(rows(["a1", "assistant"], ["q1", "user"]), "q1", false)).toBe(true);
  });
  it("room: a newer assistant row does not block", () => {
    expect(isTurnSuperseded(rows(["a1", "assistant"], ["q2", "user"], ["q1", "user"]), "q2", true)).toBe(false);
  });
  it("room: a newer user row blocks", () => {
    expect(isTurnSuperseded(rows(["q2", "user"], ["q1", "user"]), "q1", true)).toBe(true);
  });
  it("room: a newer user row behind a newer assistant row still blocks", () => {
    expect(isTurnSuperseded(rows(["a9", "assistant"], ["q2", "user"], ["q1", "user"]), "q1", true)).toBe(true);
  });
  it("an id that is not in the rows blocks (both modes)", () => {
    expect(isTurnSuperseded(rows(["q1", "user"]), "missing", false)).toBe(true);
    expect(isTurnSuperseded(rows(["q1", "user"]), "missing", true)).toBe(true);
  });
  it("no rows blocks", () => {
    expect(isTurnSuperseded([], "q1", true)).toBe(true);
  });
});

describe("privateTurnHistory", () => {
  // newest first: q (the question), then a1, q1, a2, q2 ... back in time
  const turns = (count: number, size = 10) =>
    Array.from({ length: count }, (_, i) => ({
      id: `m${i}`,
      role: i % 2 ? "assistant" : "user",
      content: `${i}`.padEnd(size, "."),
    }));
  const ids = (out: { id: string }[]) => out.map((m) => m.id);

  it("sends a short conversation whole, oldest first", () => {
    expect(ids(privateTurnHistory(turns(5)))).toEqual(["m4", "m3", "m2", "m1", "m0"]);
  });

  it("keeps the newest rows up to the row bound, and opens on a question", () => {
    const out = privateTurnHistory(turns(100));
    expect(PRIVATE_HISTORY_ROWS).toBe(40);
    // m39 is an answer cut off from its question, so the history opens on m38.
    expect(out).toHaveLength(39);
    expect(out[0].id).toBe("m38");
    expect(out[0].role).toBe("user");
    expect(out[out.length - 1].id).toBe("m0");
  });

  it("stops at the size bound before the row bound", () => {
    // 100 characters a row, 450 allowed: four rows fit, the fifth would not.
    const out = privateTurnHistory(turns(20, 100), 40, 450);
    expect(ids(out)).toEqual(["m2", "m1", "m0"]); // m3 is an answer, dropped from the front
  });

  it("a row that fits exactly is kept", () => {
    expect(ids(privateTurnHistory(turns(20, 100), 40, 300))).toEqual(["m2", "m1", "m0"]);
    expect(ids(privateTurnHistory(turns(20, 100), 40, 299))).toEqual(["m0"]);
  });

  it("always sends the question, however long it is", () => {
    const out = privateTurnHistory([{ id: "q", role: "user", content: "x".repeat(5000) }, ...turns(4)], 40, 100);
    expect(ids(out)).toEqual(["q"]);
  });

  it("a row bound of one sends the question alone", () => {
    expect(ids(privateTurnHistory(turns(9), 1))).toEqual(["m0"]);
  });

  it("uses the default size bound", () => {
    expect(PRIVATE_HISTORY_CHARS).toBe(60_000);
    // 30,000 characters a row: the question and one more fit, and that one is an answer.
    expect(ids(privateTurnHistory(turns(6, 30_000)))).toEqual(["m0"]);
    expect(ids(privateTurnHistory(turns(6, 20_000)))).toEqual(["m2", "m1", "m0"]);
  });

  it("no rows sends nothing", () => {
    expect(privateTurnHistory([])).toEqual([]);
  });
});

describe("roomTurnHistory", () => {
  // newest first, as getPulseMessages returns them
  const newestFirst = Array.from({ length: 20 }, (_, i) => ({ id: `m${20 - i}` }));

  it("returns the question plus ROOM_HISTORY_EARLIER earlier rows, oldest first", () => {
    const out = roomTurnHistory(newestFirst, "m20");
    expect(ROOM_HISTORY_EARLIER).toBe(8);
    expect(out.map((m) => m.id)).toEqual(["m12", "m13", "m14", "m15", "m16", "m17", "m18", "m19", "m20"]);
  });

  it("ends on the question and leaves out rows saved after it", () => {
    const out = roomTurnHistory(newestFirst, "m18", 2);
    expect(out.map((m) => m.id)).toEqual(["m16", "m17", "m18"]);
  });

  it("a short room returns what exists", () => {
    const out = roomTurnHistory([{ id: "m2" }, { id: "m1" }], "m2");
    expect(out.map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("an unknown id returns an empty history", () => {
    expect(roomTurnHistory(newestFirst, "nope")).toEqual([]);
  });
});
