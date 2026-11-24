import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ctorCalls: unknown[] = [];
vi.mock("@anthropic-ai/sdk", () => ({
  default: class FakeAnthropic {
    messages = { create: vi.fn() };
    constructor(opts: unknown) { ctorCalls.push(opts); }
  },
}));

// T9: the openai-compat adapter constructs a real `openai` client. Capture its
// ctor args so the sovereignty assertions can name the exact key + endpoint.
const oaCtorCalls: unknown[] = [];
// Reasoning knob: the request BODY is the observable, so record create() calls too.
const oaCreateMock = vi.fn();
vi.mock("openai", () => ({
  default: class FakeOpenAI {
    chat = { completions: { create: (p: unknown, o?: unknown) => oaCreateMock(p, o) } };
    constructor(opts: unknown) { oaCtorCalls.push(opts); }
  },
}));

// T6: the factory does a discrete pooled read for the per-workspace BYOK key.
const byokPolicy = (mode: "byok" | "sovereign") => ({
  deploymentMode: mode,
  provider: { kind: "anthropic" as const, baseUrl: null },
  models: { interface: null, engine: null },
});
// T9: openai-compat policies - provider kind, baseUrl and per-role model ids.
const compatPolicy = (
  mode: "byok" | "sovereign",
  baseUrl: string,
  models: { interface: string | null; engine: string | null },
) => ({ deploymentMode: mode, provider: { kind: "openai-compat" as const, baseUrl }, models });
vi.mock("./policy-store", () => ({
  readWorkspaceModelConfig: vi.fn(async (id: string) => {
    if (id === "ws-byok") return { policy: byokPolicy("byok"), byokProviderKey: "sk-workspace" };
    if (id === "ws-byok-broken") return { policy: byokPolicy("byok"), byokProviderKey: null };
    if (id === "ws-sovereign-broken") return { policy: byokPolicy("sovereign"), byokProviderKey: null };
    if (id === "ws-saas-with-key") return { policy: null, byokProviderKey: "sk-saas-own" };
    // Written before the Critical-1 write rule existed; the READ schema is
    // lenient by design, so rows in this shape still parse and must fail closed.
    if (id === "ws-legacy-anthropic-gateway")
      return {
        policy: {
          deploymentMode: "sovereign" as const,
          provider: { kind: "anthropic" as const, baseUrl: "https://gw.internal/v1" },
          models: { interface: null, engine: null },
        },
        byokProviderKey: "sk-workspace",
      };
    // Same leniency, openai-compat side: sovereign with a null baseUrl would
    // resolve to the OpenAI SDK default (api.openai.com) on the workspace's key.
    if (id === "ws-legacy-sovereign-nobaseurl")
      return {
        policy: {
          deploymentMode: "sovereign" as const,
          provider: { kind: "openai-compat" as const, baseUrl: null },
          models: { interface: "qwen3-32b", engine: "glm-5" },
        },
        byokProviderKey: "sk-vllm-token",
      };
    if (id === "ws-sov")
      return {
        policy: compatPolicy("sovereign", "http://vllm.internal:8000/v1", {
          interface: "qwen3-32b",
          engine: "glm-5",
        }),
        byokProviderKey: "sk-vllm-token",
      };
    if (id === "ws-broken")
      return {
        policy: compatPolicy("sovereign", "http://x.test/v1", { interface: "a", engine: "b" }),
        byokProviderKey: null,
      };
    if (id === "ws-nomodel")
      return {
        policy: compatPolicy("byok", "http://x.test/v1", { interface: "m1", engine: null }),
        byokProviderKey: "sk-x",
      };
    if (id === "ws-sovereign") return { policy: byokPolicy("sovereign"), byokProviderKey: "sk-workspace" };
    if (id === "ws-policy-corrupt") throw new Error("workspace ws-policy-corrupt model policy is unreadable");
    if (id === "ws-anthropic-models")
      return {
        policy: {
          deploymentMode: "byok" as const,
          provider: { kind: "anthropic" as const, baseUrl: null },
          models: { interface: "claude-policy-haiku", engine: "claude-policy-sonnet" },
        },
        byokProviderKey: "sk-workspace",
      };
    return { policy: null, byokProviderKey: null };
  }),
}));

import type Anthropic from "@anthropic-ai/sdk";
import { getModelClient, isAiConfigured, type ModelClient } from "./provider";
import { AI_MODELS } from "../ai-models";

// Compile-time: the real SDK client must satisfy ModelClient (the seam's whole point).
// ESCAPE HATCH: if this conditional type errors because of the SDK's create() overloads,
// delete these two lines and instead cast inside provider.ts (`client as ModelClient`) -
// runtime behavior is identical either way. Report which branch you took.
type _SdkSatisfiesSeam = Anthropic extends ModelClient ? true : never;
const _ok: _SdkSatisfiesSeam = true;

const ENV_KEYS = ["MY_ANTHROPIC_KEY", "ANTHROPIC_API_KEY", "AI_PROVIDER_KIND",
  "AI_BASE_URL", "AI_API_KEY", "AI_INTERFACE_MODEL", "AI_ENGINE_MODEL",
  "AI_INTERFACE_REASONING", "AI_ENGINE_REASONING"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  ctorCalls.length = 0;
  oaCtorCalls.length = 0;
  oaCreateMock.mockReset();
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});

describe("isAiConfigured", () => {
  it("false with no keys, true with either key name", async () => {
    expect(await isAiConfigured()).toBe(false);
    process.env.ANTHROPIC_API_KEY = "sk-b";
    expect(await isAiConfigured()).toBe(true);
    delete process.env.ANTHROPIC_API_KEY;
    process.env.MY_ANTHROPIC_KEY = "sk-a";
    expect(await isAiConfigured()).toBe(true);
  });

  // F4 E2: it asks the same factory the call site will use, so it can never
  // disagree with what getModelClient would do for this workspace.
  it("F4 E2: a BYOK workspace is configured even when the deployment has no key", async () => {
    expect(await isAiConfigured("ws-byok")).toBe(true);
  });

  it("F4 E2: a BYOK workspace with no usable key is NOT configured, even with a platform key", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    expect(await isAiConfigured("ws-byok-broken")).toBe(false);
  });

  it("F4 E2 + E3: a sovereign + anthropic workspace is NOT configured", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    expect(await isAiConfigured("ws-sovereign")).toBe(false);
  });

  // fails_when=a route that calls the engine passes the gate on the interface model alone
  it("answers for the model the caller will use: a policy with no engine model is not configured for the engine", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    expect(await isAiConfigured("ws-nomodel")).toBe(true);
    expect(await isAiConfigured("ws-nomodel", "interface")).toBe(true);
    expect(await isAiConfigured("ws-nomodel", "engine")).toBe(false);
    // Both named: both configured.
    expect(await isAiConfigured("ws-sov", "engine")).toBe(true);
  });
});

describe("getModelClient (env-only v0)", () => {
  it("maps roles to AI_MODELS aliases and constructs with MY_ANTHROPIC_KEY first", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-my";
    process.env.ANTHROPIC_API_KEY = "sk-fallback";
    const eng = await getModelClient("engine");
    expect(eng.modelId).toBe(AI_MODELS.sonnet);
    expect(eng.provider).toBe("anthropic");
    const intf = await getModelClient("interface");
    expect(intf.modelId).toBe(AI_MODELS.haiku);
    expect(ctorCalls[0]).toMatchObject({ apiKey: "sk-my" });
  });

  it("AI_INTERFACE_MODEL / AI_ENGINE_MODEL override the alias", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-b";
    process.env.AI_ENGINE_MODEL = "claude-opus-4-8";
    const r = await getModelClient("engine");
    expect(r.modelId).toBe("claude-opus-4-8");
  });

  it("throws a clear error when unconfigured", async () => {
    await expect(getModelClient("interface")).rejects.toThrow(/AI not configured/);
  });

  it("openai-compat kind resolves an adapter client with AI_BASE_URL and env model ids", async () => {
    process.env.AI_PROVIDER_KIND = "openai-compat";
    process.env.AI_API_KEY = "sk-or";
    process.env.AI_BASE_URL = "https://openrouter.ai/api/v1";
    process.env.AI_ENGINE_MODEL = "deepseek/deepseek-chat";
    const r = await getModelClient("engine");
    expect(r.provider).toBe("openai-compat");
    expect(r.modelId).toBe("deepseek/deepseek-chat");
    expect(typeof r.client.messages.create).toBe("function");
  });
});

describe("getModelClient (T6: per-workspace BYOK key)", () => {
  it("uses the workspace key when present, env key otherwise", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    await getModelClient("interface", { workspaceId: "ws-byok" });
    expect(ctorCalls.at(-1)).toMatchObject({ apiKey: "sk-workspace" });
    await getModelClient("interface", { workspaceId: "ws-plain" });
    expect(ctorCalls.at(-1)).toMatchObject({ apiKey: "sk-platform" });
  });

  it("a saas workspace that stored its own key still uses that key", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    await getModelClient("engine", { workspaceId: "ws-saas-with-key" });
    expect(ctorCalls.at(-1)).toMatchObject({ apiKey: "sk-saas-own" });
  });

  it("byok mode with NO usable key THROWS - never the platform key (eng-review 2A)", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    const before = ctorCalls.length;
    await expect(getModelClient("interface", { workspaceId: "ws-byok-broken" }))
      .rejects.toThrow(/workspace model key missing or invalid/);
    expect(ctorCalls.length).toBe(before); // platform client was never constructed
  });

  it("sovereign mode with NO usable key THROWS too", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    const before = ctorCalls.length;
    await expect(getModelClient("engine", { workspaceId: "ws-sovereign-broken" }))
      .rejects.toThrow(/sovereign/);
    expect(ctorCalls.length).toBe(before);
  });

  it("F4 E3: a stored sovereign + anthropic policy THROWS even with a workspace key - it would dial api.anthropic.com", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    await expect(getModelClient("interface", { workspaceId: "ws-sovereign" }))
      .rejects.toThrow(/deploymentMode "sovereign" requires kind "openai-compat"/);
    expect(ctorCalls.length).toBe(0);
    expect(oaCtorCalls.length).toBe(0);
  });
});

describe("getModelClient (T9: policy-driven router)", () => {
  it("workspace openai-compat policy wins over env and platform", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    process.env.AI_PROVIDER_KIND = "openai-compat";
    process.env.AI_API_KEY = "sk-env";
    process.env.AI_BASE_URL = "https://openrouter.ai/api/v1";
    const r = await getModelClient("engine", { workspaceId: "ws-sov" });
    expect(r.provider).toBe("openai-compat");
    expect(r.modelId).toBe("glm-5");
    // The workspace's OWN key and OWN endpoint - not the env pair, not the platform key.
    expect(oaCtorCalls.at(-1)).toMatchObject({
      apiKey: "sk-vllm-token",
      baseURL: "http://vllm.internal:8000/v1",
    });
    expect(ctorCalls.length).toBe(0); // no Anthropic client anywhere near this request
  });

  it("openai-compat policy with no usable key THROWS - never the platform provider (2A, openai branch)", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    await expect(getModelClient("engine", { workspaceId: "ws-broken" }))
      .rejects.toThrow(/no API key is stored/);
    expect(ctorCalls.length).toBe(0); // platform Anthropic constructor never called
    expect(oaCtorCalls.length).toBe(0);
  });

  it("openai-compat policy missing a model id for the role THROWS a NAMED error - never borrows Claude alias ids (11A)", async () => {
    await expect(getModelClient("engine", { workspaceId: "ws-nomodel" }))
      .rejects.toThrow(/names no model for role "engine"/);
    // the sibling role IS configured and still resolves
    const ok = await getModelClient("interface", { workspaceId: "ws-nomodel" });
    expect(ok.modelId).toBe("m1");
  });

  it("policy model ids override env model ids per role", async () => {
    process.env.AI_ENGINE_MODEL = "should-not-win";
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    const r = await getModelClient("engine", { workspaceId: "ws-sov" });
    expect(r.modelId).toBe("glm-5");
    // ...and on the anthropic BYOK path too
    const a = await getModelClient("engine", { workspaceId: "ws-anthropic-models" });
    expect(a.modelId).toBe("claude-policy-sonnet");
    expect(ctorCalls.at(-1)).toMatchObject({ apiKey: "sk-workspace" });
  });

  it("T7-review A: a byok/sovereign workspace cannot bypass the 2A guard via the env openai-compat branch", async () => {
    // Before T9 the env branch returned BEFORE the workspace lookup, so this
    // workspace silently rode AI_API_KEY. Workspace policy now resolves first.
    process.env.AI_PROVIDER_KIND = "openai-compat";
    process.env.AI_API_KEY = "sk-env";
    process.env.AI_BASE_URL = "https://openrouter.ai/api/v1";
    await expect(getModelClient("interface", { workspaceId: "ws-byok-broken" }))
      .rejects.toThrow(/workspace model key missing or invalid/);
    expect(oaCtorCalls.length).toBe(0); // never built an env-keyed adapter
    expect(ctorCalls.length).toBe(0);
  });

  it("T9 Critical 1: a stored anthropic policy carrying a baseUrl THROWS - it must not dial api.anthropic.com behind the admin's back", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    await expect(getModelClient("interface", { workspaceId: "ws-legacy-anthropic-gateway" }))
      .rejects.toThrow(/provider\.baseUrl with kind "anthropic", which is not routable/);
    expect(ctorCalls.length).toBe(0);
    expect(oaCtorCalls.length).toBe(0);
  });

  it("T9 Critical 1 (openai-compat twin): a stored sovereign policy with NO baseUrl THROWS - it must not resolve to api.openai.com", async () => {
    process.env.MY_ANTHROPIC_KEY = "sk-platform";
    process.env.OPENAI_BASE_URL = "https://api.openai.com/v1";
    try {
      await expect(getModelClient("engine", { workspaceId: "ws-legacy-sovereign-nobaseurl" }))
        .rejects.toThrow(/deploymentMode "sovereign" requires provider\.baseUrl/);
      expect(oaCtorCalls.length).toBe(0); // no adapter client was ever constructed
      expect(ctorCalls.length).toBe(0);
    } finally {
      delete process.env.OPENAI_BASE_URL;
    }
  });

  it("ordering flip: a saas workspace holding its own key beats AI_PROVIDER_KIND=openai-compat", async () => {
    // Behavior change for self-hosted openai-compat deployments: pre-T9 the env
    // branch returned first and the workspace's key was never consulted.
    process.env.AI_PROVIDER_KIND = "openai-compat";
    process.env.AI_API_KEY = "sk-env";
    process.env.AI_BASE_URL = "https://openrouter.ai/api/v1";
    const r = await getModelClient("interface", { workspaceId: "ws-saas-with-key" });
    expect(r.provider).toBe("anthropic");
    expect(ctorCalls.at(-1)).toMatchObject({ apiKey: "sk-saas-own" });
    expect(oaCtorCalls.length).toBe(0);
  });

  it("a workspace with no policy still falls through to the env branch (unchanged)", async () => {
    process.env.AI_PROVIDER_KIND = "openai-compat";
    process.env.AI_API_KEY = "sk-env";
    process.env.AI_BASE_URL = "https://openrouter.ai/api/v1";
    const r = await getModelClient("interface", { workspaceId: "ws-plain" });
    expect(r.provider).toBe("openai-compat");
    expect(oaCtorCalls.at(-1)).toMatchObject({ apiKey: "sk-env" });
  });
});

// Per-role reasoning knob (backlog "Blocking", 2026-08-24). The env branch is the
// qualification harness's path, so the knob lives there: interface = off (a
// reasoning-by-default model must not be judged on our shared token budget),
// engine = operator's choice. Values are validated LOUDLY - a typo that silently
// sends nothing is the exact failure this knob exists to end.
describe("getModelClient (env reasoning knob)", () => {
  const okBody = { id: "c", model: "m", choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
  const compatEnv = () => {
    process.env.AI_PROVIDER_KIND = "openai-compat";
    process.env.AI_API_KEY = "sk-or";
    process.env.AI_INTERFACE_MODEL = "deepseek/deepseek-v4-flash-0731";
    process.env.AI_ENGINE_MODEL = "deepseek/deepseek-v4-pro";
  };
  const send = (r: Awaited<ReturnType<typeof getModelClient>>) =>
    r.client.messages.create({ model: r.modelId, max_tokens: 10, messages: [{ role: "user", content: "x" }] });

  it("AI_INTERFACE_REASONING=off reaches the interface request only - engine stays byte-identical", async () => {
    compatEnv();
    process.env.AI_INTERFACE_REASONING = "off";
    oaCreateMock.mockResolvedValue(okBody);
    await send(await getModelClient("interface"));
    await send(await getModelClient("engine"));
    expect(oaCreateMock.mock.calls[0][0].reasoning).toEqual({ enabled: false });
    expect("reasoning" in oaCreateMock.mock.calls[1][0]).toBe(false);
  });

  it("AI_ENGINE_REASONING=high pins the engine's effort", async () => {
    compatEnv();
    process.env.AI_ENGINE_REASONING = "high";
    oaCreateMock.mockResolvedValue(okBody);
    await send(await getModelClient("engine"));
    expect(oaCreateMock.mock.calls[0][0].reasoning).toEqual({ effort: "high" });
  });

  it("an unknown value THROWS naming the var and the accepted values - never a silent no-op", async () => {
    compatEnv();
    process.env.AI_INTERFACE_REASONING = "of";
    await expect(getModelClient("interface")).rejects.toThrow(/AI_INTERFACE_REASONING.*"of".*off/);
  });

  it("a workspace openai-compat policy ignores the deployment's env knob (policy has no reasoning field yet)", async () => {
    process.env.AI_INTERFACE_REASONING = "off";
    oaCreateMock.mockResolvedValue(okBody);
    await send(await getModelClient("interface", { workspaceId: "ws-sov" }));
    expect("reasoning" in oaCreateMock.mock.calls[0][0]).toBe(false);
  });
});
