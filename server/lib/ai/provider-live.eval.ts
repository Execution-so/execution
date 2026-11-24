import "dotenv/config";
import { describe, it, expect } from "vitest";
import { OpenAICompatClient } from "./openai-compat";

// eng-review 10A: the smoke honors the SAME env contract as the factory -
// AI_BASE_URL/AI_API_KEY name the endpoint under test; OpenRouter is only the
// zero-config dev default. NEVER cross-name a private endpoint's key into
// OPENROUTER_API_KEY - that would transmit an in-perimeter credential to a
// third party and stamp PASS on an endpoint that was never tested.
//
// The base URL default is paired to the KEY it goes with, not applied
// unconditionally: an AI_API_KEY with no AI_BASE_URL means "use this
// provider's own default endpoint" (matches provider.ts:65, which passes
// baseUrl through with no fallback) - defaulting it to OpenRouter would send
// an in-perimeter key to a third party by endpoint/key mismatch rather than
// by cross-naming, the same failure eng-review 10A forbids from the other
// direction. OpenRouter is the base URL default ONLY when OPENROUTER_API_KEY
// is what supplied the key.
const SMOKE_KEY = process.env.AI_API_KEY || process.env.OPENROUTER_API_KEY;
const SMOKE_BASE = process.env.AI_BASE_URL
  || (process.env.AI_API_KEY ? undefined : "https://openrouter.ai/api/v1");
const RUN = process.env.RUN_PROVIDER_SMOKE === "1" && Boolean(SMOKE_KEY);
const MODEL = process.env.SMOKE_MODEL || process.env.AI_ENGINE_MODEL || "deepseek/deepseek-chat";

describe.skipIf(!RUN)("live openai-compat smoke (endpoint under test)", () => {
  it("completes one forced tool call with parseable input", async () => {
    const client = new OpenAICompatClient({
      apiKey: SMOKE_KEY!,
      baseUrl: SMOKE_BASE,
    });
    const res = await client.messages.create({
      model: MODEL, max_tokens: 300,
      system: "Call the tool. Do not answer in prose.",
      messages: [{ role: "user", content: "Report status green with score 7." }],
      tools: [{ name: "report_status", description: "Report a status",
        input_schema: { type: "object", properties: { status: { type: "string" }, score: { type: "number" } }, required: ["status", "score"] } }],
      tool_choice: { type: "tool", name: "report_status" },
    });
    const tu = res.content.find((b) => b.type === "tool_use") as any;
    expect(tu?.name).toBe("report_status");
    expect(typeof tu?.input?.status).toBe("string");
  }, 60_000);
});
