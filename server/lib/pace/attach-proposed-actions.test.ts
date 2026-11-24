import { describe, it, expect } from "vitest";
import { actionBelongsToMessage } from "./attach-proposed-actions";

const msg = { id: "msg-1", createdAt: new Date("2026-01-01T10:00:00Z") };

describe("actionBelongsToMessage", () => {
  it("explicit link attaches to its message even far outside the timestamp window", () => {
    const action = { messageId: "msg-1", proposedAt: new Date("2026-01-01T09:00:00Z") }; // 1h before
    expect(actionBelongsToMessage(action, msg)).toBe(true);
  });

  it("explicit link does NOT attach to a different message whose window it falls in", () => {
    const action = { messageId: "msg-OTHER", proposedAt: new Date("2026-01-01T10:00:01Z") }; // inside window
    expect(actionBelongsToMessage(action, msg)).toBe(false);
  });

  it("null messageId attaches via the timestamp window -2s/+30s (legacy fallback)", () => {
    const inWindow = { messageId: null, proposedAt: new Date("2026-01-01T10:00:05Z") }; // +5s
    const before2s = { messageId: null, proposedAt: new Date("2026-01-01T09:59:59Z") }; // -1s
    const tooEarly = { messageId: null, proposedAt: new Date("2026-01-01T09:59:50Z") }; // -10s, outside
    const tooLate = { messageId: null, proposedAt: new Date("2026-01-01T10:00:31Z") }; // +31s, outside
    expect(actionBelongsToMessage(inWindow, msg)).toBe(true);
    expect(actionBelongsToMessage(before2s, msg)).toBe(true);
    expect(actionBelongsToMessage(tooEarly, msg)).toBe(false);
    expect(actionBelongsToMessage(tooLate, msg)).toBe(false);
  });

  it("accepts string timestamps too (history rows may serialize dates)", () => {
    const action = { messageId: null, proposedAt: "2026-01-01T10:00:10Z" };
    expect(actionBelongsToMessage(action, { id: "x", createdAt: "2026-01-01T10:00:00Z" })).toBe(true);
  });
});
