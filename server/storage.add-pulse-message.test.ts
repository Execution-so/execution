import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../auth", () => ({
  generateInvitationToken: vi.fn(() => "fake"),
  getInvitationExpiry: vi.fn(() => new Date()),
}));
vi.mock("./edition-pace", () => ({
  tagMessageForFocusDrift: vi.fn(() => Promise.resolve()),
}));

const valuesSpy = vi.fn();
vi.mock("./db", () => ({
  db: {
    insert: vi.fn(() => ({
      values: valuesSpy,
    })),
  },
}));

import { addPulseMessage } from "./storage";
import { tagMessageForFocusDrift } from "./edition-pace";

/**
 * The kit's no-dash rule at the one save point every Pace reply passes
 * through (both chat routes, onboarding, the mock). #300 stripped at render
 * only, so `pulse_messages.content` still carried the raw dashes for anything
 * that reads the column directly (a digest, an export).
 */
describe("addPulseMessage dash strip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    valuesSpy.mockImplementation((row: any) => ({
      returning: () => Promise.resolve([{ id: "m-1", ...row }]),
    }));
  });

  it("stores an assistant reply without the em dash Pace wrote", async () => {
    // A live onboarding reply saved 2026-09-06 read "Love those goals — clear, measurable"
    const saved = await addPulseMessage({
      conversationId: "c-1",
      role: "assistant",
      content: "Love those goals — clear, measurable targets for 2026–2027.",
    });
    expect(valuesSpy.mock.calls[0][0].content).toBe(
      "Love those goals, clear, measurable targets for 2026-2027.",
    );
    expect(saved.content).not.toMatch(/[–—]/);
  });

  it("stores a user message exactly as typed, dashes included", async () => {
    await addPulseMessage({
      conversationId: "c-1",
      role: "user",
      content: "Growth — maybe Scale-up",
    });
    expect(valuesSpy.mock.calls[0][0].content).toBe("Growth — maybe Scale-up");
  });
});

// fails_when=a saved user message no longer reaches Focus Drift tagging, or a Pace reply does
describe("addPulseMessage Focus Drift tagging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    valuesSpy.mockImplementation((row: any) => ({
      returning: () => Promise.resolve([{ id: "m-1", ...row }]),
    }));
  });

  it("queues a user message, through the edition seam", async () => {
    await addPulseMessage({ conversationId: "c-1", role: "user", content: "What slipped this week?" });
    await vi.waitFor(() => expect(tagMessageForFocusDrift).toHaveBeenCalledWith("m-1"));
  });

  it("leaves Pace's replies alone", async () => {
    await addPulseMessage({ conversationId: "c-1", role: "assistant", content: "Two KRs slipped." });
    await new Promise((r) => setTimeout(r, 10));
    expect(tagMessageForFocusDrift).not.toHaveBeenCalled();
  });
});
