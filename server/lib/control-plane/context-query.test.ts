import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(async () => ({ content: [{ type: "text", text: "answer" }], usage: { input_tokens: 5, output_tokens: 7 } })),
  checkTokenBudget: vi.fn(),
  consumeTokens: vi.fn(async () => ({})),
  tier: vi.fn(async () => "pro_plus"),
  documents: vi.fn(async () => ({ companyInsights: "doc insight", teamInsights: "" })),
  decisions: vi.fn(async () => [{ id: "d1", title: "Cut scope", status: "active", impact: null, decidedAt: null }]),
}));

vi.mock("../strategy-graph/graph-context-builder", () => ({
  buildStrategyGraphContext: vi.fn(async () => ({ patternSummary: "a pattern", recentActivity: "an event" })),
}));
vi.mock("../documents/document-context-builder", () => ({ buildDocumentContext: mocks.documents }));
vi.mock("../../storage", () => ({ getWorkspaceDecisions: mocks.decisions }));
vi.mock("../billing/tier-guard", () => ({ getWorkspaceTier: mocks.tier }));
vi.mock("../billing/token-tracker", () => ({ checkTokenBudget: mocks.checkTokenBudget, consumeTokens: mocks.consumeTokens }));
vi.mock("../ai/provider", () => ({
  isAiConfigured: vi.fn(async () => true),
  getModelClient: vi.fn(async () => ({ client: { messages: { create: mocks.create } }, modelId: "m" })),
}));
vi.mock("../../scripts/seed-pace-system-user", () => ({ PACE_SYSTEM_USER_ID: "pace-system" }));

import { queryContext } from "./context-query";

beforeEach(() => vi.clearAllMocks());

describe("queryContext budget and charging", () => {
  // protects=our AI bill and the Slack bot, which also calls this;
  // fails_when=a spent workspace can still reach the model.
  it("skips the model once the budget is spent, and still returns the context", async () => {
    mocks.checkTokenBudget.mockResolvedValue({ allowed: false });
    const result = await queryContext("ws1", "what changed?");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(result.relevanceSummary).toBeUndefined();
    expect(result.decisions).toHaveLength(1);
  });

  // protects=the charge landing at all: ai_request_logs.user_id is a foreign key to users;
  // fails_when=the charge uses an id that is not a seeded user.
  it("charges the tokens to the seeded Pace system user", async () => {
    mocks.checkTokenBudget.mockResolvedValue({ allowed: true });
    const result = await queryContext("ws1", "what changed?");
    expect(result.relevanceSummary).toBe("answer");
    expect(mocks.consumeTokens).toHaveBeenCalledWith(expect.objectContaining({ userId: "pace-system" }));
  });
});

// protects=the API, the MCP server and the Slack bot are no side door into a paid surface;
// fails_when=a tier check is dropped here, so a workspace that moved down a tier is still served the rows it keeps;
// no_claim=which tier has which surface (tier-config.test.ts).
describe("queryContext follows the tier", () => {
  beforeEach(() => mocks.checkTokenBudget.mockResolvedValue({ allowed: false }));

  it("serves patterns, documents and decisions to a tier that has them", async () => {
    expect(await queryContext("ws1")).toMatchObject({
      strategyPatterns: "a pattern",
      recentActivity: "an event",
      documentInsights: "doc insight",
      decisions: [{ id: "d1" }],
    });
  });

  it("serves a free workspace the event log only, and reads nothing else", async () => {
    mocks.tier.mockResolvedValueOnce("free");
    expect(await queryContext("ws1")).toEqual({
      strategyPatterns: "No computed patterns yet.",
      recentActivity: "an event",
      documentInsights: "No document insights available.",
      decisions: [],
    });
    expect(mocks.documents).not.toHaveBeenCalled();
    expect(mocks.decisions).not.toHaveBeenCalled();
  });

  // Team has rooms and decisions; patterns and documents start at Business.
  it("serves Team its decisions and neither patterns nor documents", async () => {
    mocks.tier.mockResolvedValueOnce("pro");
    expect(await queryContext("ws1")).toMatchObject({
      strategyPatterns: "No computed patterns yet.",
      documentInsights: "No document insights available.",
      decisions: [{ id: "d1" }],
    });
  });
});
