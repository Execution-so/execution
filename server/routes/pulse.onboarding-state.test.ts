/**
 * POST /api/pulse/onboarding carries the interview state from turn to turn
 * (the 2026-05-08 bug: "25 people across engineering, product, and design"
 * sent Pace back to the first question).
 *
 * The fix is route wiring: read the state the last assistant message saved,
 * render it into the system prompt, force the model to return the updated
 * state, save that on the new assistant message for the next turn. The model
 * client is stubbed here: which question it asks next is the model's choice,
 * so what this pins is the carry the route owns. The parse and merge helpers
 * have their own tests in server/lib/pace/onboarding-state.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ONBOARDING_TOOL_NAME,
  emptyOnboardingState,
  formatStateForPrompt,
} from "../lib/pace/onboarding-state";
import { ONBOARDING_FIRST_QUESTION } from "@shared/onboarding";

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", fullName: "Dana Lee" };
    next();
  },
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

const create = vi.hoisted(() => vi.fn());
vi.mock("../lib/ai/provider", () => ({
  isAiConfigured: vi.fn(async () => true),
  getModelClient: vi.fn(async () => ({ client: { messages: { create } }, modelId: "stub-engine" })),
}));

const storage = vi.hoisted(() => ({
  getWorkspaceMember: vi.fn(),
  getPulseConversation: vi.fn(),
  getWorkspace: vi.fn(),
  getPulseMessages: vi.fn(),
  addPulseMessage: vi.fn(),
  getOrCreatePulseConversation: vi.fn(),
}));
vi.mock("../storage", async (importOriginal) => ({ ...(await importOriginal<object>()), ...storage }));
vi.mock("../lib/billing/token-tracker", () => ({
  checkTokenBudget: vi.fn(),
  consumeTokens: vi.fn(async () => undefined),
}));

import pulseRouter from "./pulse";

const WS = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const STAGE_QUESTION = "What stage is the company at: Startup, Growth, Scale-up or Enterprise?";

const answeredBefore = {
  ...emptyOnboardingState(),
  companyDescription: "B2B SaaS for product teams",
  userRole: "Head of Product",
  okrScope: "company" as const,
};
const answeredAfter = { ...answeredBefore, headcount: 25, teamStructure: "engineering, product, design" };

function toolTurn(extracted: object, nextQuestion: string) {
  return {
    usage: { input_tokens: 100, output_tokens: 20 },
    content: [
      {
        type: "tool_use",
        id: "tu_1",
        name: ONBOARDING_TOOL_NAME,
        input: { extracted, acknowledgment: "A team of 25, got it.", nextQuestion, isComplete: false },
      },
    ],
  };
}

async function postOnboarding(message: string, conversationId: string | null = CONV) {
  const layer = (pulseRouter as any).stack.find((l: any) => l.route?.path === "/onboarding" && l.route.methods.post);
  const handlers = layer.route.stack.map((s: any) => s.handle);
  const req: any = { body: { message, workspaceId: WS, conversationId: conversationId ?? undefined }, headers: {}, params: {} };
  const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  for (const handle of handlers) {
    let next = false;
    await handle(req, res, () => { next = true; });
    if (!next) break;
  }
  return res;
}

describe("POST /api/pulse/onboarding carries the interview state between turns", () => {
  // The transcript as getPulseMessages returns it: newest first.
  let transcript: any[];

  beforeEach(() => {
    vi.clearAllMocks();
    storage.getWorkspaceMember.mockResolvedValue({ userId: "user-1", workspaceId: WS, role: "owner" });
    storage.getPulseConversation.mockResolvedValue({ id: CONV, userId: "user-1", workspaceId: WS });
    storage.getWorkspace.mockResolvedValue({ id: WS, name: "Acme" });
    transcript = [
      { role: "assistant", content: "How many people work at Acme?", metadata: { onboardingState: answeredBefore } },
      { role: "user", content: "Head of Product, OKRs for the whole company", metadata: null },
    ];
    storage.getPulseMessages.mockImplementation(async () => transcript);
    storage.addPulseMessage.mockImplementation(async (m: any) => {
      transcript.unshift({ role: m.role, content: m.content, metadata: m.metadata ?? null });
      return m;
    });
  });

  it("renders the saved state into the prompt, saves the new state, and the next turn starts from it", async () => {
    create.mockResolvedValueOnce(toolTurn(answeredAfter, STAGE_QUESTION));
    const res = await postOnboarding("25 people across engineering, product, and design");

    expect(res.status).not.toHaveBeenCalled();
    const call = create.mock.calls[0][0];
    expect(call.tool_choice).toEqual({ type: "tool", name: ONBOARDING_TOOL_NAME });
    expect(call.system).toContain(formatStateForPrompt(answeredBefore));
    expect(call.messages.at(-1)).toEqual({
      role: "user",
      content: "25 people across engineering, product, and design",
    });

    const body = res.json.mock.calls[0][0].data;
    expect(body.response).toContain(STAGE_QUESTION);
    expect(body.extractedState).toMatchObject({ companyDescription: "B2B SaaS for product teams", headcount: 25 });
    const saved = storage.addPulseMessage.mock.calls.map((c) => c[0]).find((m) => m.role === "assistant");
    expect(saved.metadata.onboardingState).toMatchObject({ headcount: 25, teamStructure: "engineering, product, design" });

    // Turn two reads what turn one saved: headcount is answered, stage is next.
    create.mockResolvedValueOnce(toolTurn({ ...answeredAfter, stage: "Growth" }, "What are the goals for this year?"));
    await postOnboarding("Growth");
    const second = create.mock.calls[1][0].system as string;
    expect(second).toContain(formatStateForPrompt(answeredAfter));
    expect(second).toMatch(/Company size[^\n]*✅ 25/);
    expect(second).toMatch(/Company stage[^\n]*❌ NOT ANSWERED/);
  });
});

// 2026-11-28 self-host proof: the first try failed (Anthropic 401), so the
// client never got a conversation id. The retry found the same onboarding
// conversation and saved the first question again: it showed twice.
describe("POST /api/pulse/onboarding after a failed first try", () => {
  it("saves the first question once, and the retry carries the saved transcript", async () => {
    vi.clearAllMocks();
    const transcript: any[] = [];
    storage.getWorkspaceMember.mockResolvedValue({ userId: "user-1", workspaceId: WS, role: "owner" });
    storage.getWorkspace.mockResolvedValue({ id: WS, name: "Acme" });
    storage.getOrCreatePulseConversation.mockResolvedValue({ id: CONV, userId: "user-1", workspaceId: WS });
    storage.getPulseMessages.mockImplementation(async () => [...transcript]);
    storage.addPulseMessage.mockImplementation(async (m: any) => {
      transcript.unshift({ role: m.role, content: m.content, metadata: m.metadata ?? null });
      return m;
    });

    create.mockRejectedValueOnce(Object.assign(new Error("invalid x-api-key"), { status: 401 }));
    const failed = await postOnboarding("We build OKR software", null);
    expect(failed.status).toHaveBeenCalledWith(503);

    create.mockResolvedValueOnce(toolTurn(answeredBefore, STAGE_QUESTION));
    await postOnboarding("We build OKR software", null);

    const firstQuestions = transcript.filter((m) => m.role === "assistant" && m.content === ONBOARDING_FIRST_QUESTION);
    expect(firstQuestions).toHaveLength(1);
    expect(create.mock.calls.at(-1)![0].messages[0]).toEqual({ role: "assistant", content: ONBOARDING_FIRST_QUESTION });
  });
});
