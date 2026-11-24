import { describe, it, expect } from "vitest";
import { modelPolicySchema, modelPolicySchemaStrict, parseStoredModelPolicy } from "./policy";

describe("modelPolicySchema (READ path - lenient)", () => {
  it("fills defaults for an empty object", () => {
    const p = modelPolicySchema.parse({});
    expect(p.deploymentMode).toBe("saas");
    expect(p.provider.kind).toBe("anthropic");
    expect(p.provider.baseUrl).toBeNull();
    expect(p.models.interface).toBeNull();
    expect(p.models.engine).toBeNull();
  });

  it("accepts a full sovereign policy", () => {
    const p = modelPolicySchema.parse({
      deploymentMode: "sovereign",
      provider: { kind: "openai-compat", baseUrl: "http://vllm.internal:8000/v1" },
      models: { interface: "qwen3-32b", engine: "glm-5" },
    });
    expect(p.provider.baseUrl).toContain("vllm");
    expect(p.models.engine).toBe("glm-5");
  });

  it("8A: strips unknown keys so a policy written by a NEWER deploy still reads", () => {
    const p = modelPolicySchema.parse({ deploymentMode: "byok", futureField: 1 });
    expect(p.deploymentMode).toBe("byok");
    expect(p).not.toHaveProperty("futureField");
  });

  it("8A: an openai-compat policy with no model ids still READ-parses", () => {
    const p = modelPolicySchema.parse({ provider: { kind: "openai-compat", baseUrl: "https://x.test/v1" } });
    expect(p.provider.kind).toBe("openai-compat");
    expect(p.models.interface).toBeNull();
  });
});

describe("modelPolicySchemaStrict (WRITE path)", () => {
  it("8A: rejects unknown keys (admin typos)", () => {
    expect(modelPolicySchemaStrict.safeParse({ deploymentMode: "byok", futureField: 1 }).success).toBe(false);
  });

  it("8A: rejects unknown keys in the NESTED objects too (baseUrI typo)", () => {
    expect(modelPolicySchemaStrict.safeParse({
      provider: { kind: "anthropic", baseUrI: "https://x.test/v1" },
    }).success).toBe(false);
    expect(modelPolicySchemaStrict.safeParse({
      models: { interface: "a", engine: "b", enginee: "c" },
    }).success).toBe(false);
  });

  it("11A: rejects openai-compat without BOTH model ids, naming `models`", () => {
    const r = modelPolicySchemaStrict.safeParse({
      provider: { kind: "openai-compat", baseUrl: "https://x.test/v1" },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.path).toContain("models");
      expect(r.error.issues[0]?.message).toMatch(/models\.interface and models\.engine/);
    }
  });

  it("11A: accepts openai-compat when both model ids are present", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "sovereign",
      provider: { kind: "openai-compat", baseUrl: "https://x.test/v1" },
      models: { interface: "qwen3-32b", engine: "glm-5" },
    });
    expect(r.success).toBe(true);
  });

  it("accepts a plain byok policy", () => {
    expect(modelPolicySchemaStrict.safeParse({ deploymentMode: "byok" }).success).toBe(true);
  });

  it("T9 Critical 1: rejects a baseUrl on kind anthropic - nothing dials it, so accepting it fakes a perimeter", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "sovereign",
      provider: { kind: "anthropic", baseUrl: "https://gw.internal/v1" },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.path).toEqual(["provider", "baseUrl"]);
      expect(r.error.issues[0]?.message).toMatch(/only supported with kind "openai-compat"/);
    }
    // ...and the same shape is still fine with a null baseUrl outside sovereign
    expect(modelPolicySchemaStrict.safeParse({
      deploymentMode: "byok",
      provider: { kind: "anthropic", baseUrl: null },
    }).success).toBe(true);
  });

  it("F4 E3: rejects sovereign + kind anthropic - it always dials api.anthropic.com, so the perimeter is fake", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "sovereign",
      provider: { kind: "anthropic", baseUrl: null },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.path).toEqual(["provider", "kind"]);
      expect(r.error.issues[0]?.message).toMatch(/sovereign.*openai-compat/);
    }
    // the default provider kind is anthropic, so a bare sovereign policy is the same leak
    expect(modelPolicySchemaStrict.safeParse({ deploymentMode: "sovereign" }).success).toBe(false);
  });

  it("T9 Important 2: sovereign + openai-compat REQUIRES an explicit baseUrl (null routes to api.openai.com)", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "sovereign",
      provider: { kind: "openai-compat", baseUrl: null },
      models: { interface: "m1", engine: "m2" },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.path).toEqual(["provider", "baseUrl"]);
      expect(r.error.issues[0]?.message).toMatch(/requires an explicit provider\.baseUrl/);
    }
  });

  it("T9 Important 2: byok + openai-compat with no baseUrl still works (the BYOK-OpenAI customer)", () => {
    expect(modelPolicySchemaStrict.safeParse({
      deploymentMode: "byok",
      provider: { kind: "openai-compat", baseUrl: null },
      models: { interface: "gpt-5", engine: "gpt-5" },
    }).success).toBe(true);
  });
});

describe("parseStoredModelPolicy", () => {
  it("null/undefined raw is NOT invalid - it just means platform defaults", () => {
    expect(parseStoredModelPolicy(null)).toEqual({ policy: null, invalid: false });
    expect(parseStoredModelPolicy(undefined)).toEqual({ policy: null, invalid: false });
  });

  it("unparseable non-null raw is flagged invalid so callers can fail closed", () => {
    expect(parseStoredModelPolicy({ provider: { kind: "gemini" } })).toEqual({ policy: null, invalid: true });
    expect(parseStoredModelPolicy("not-an-object")).toEqual({ policy: null, invalid: true });
  });

  it("returns the parsed policy for readable stored values", () => {
    const r = parseStoredModelPolicy({ deploymentMode: "byok", futureField: true });
    expect(r.invalid).toBe(false);
    expect(r.policy?.deploymentMode).toBe("byok");
  });
});

// Whole-branch review hygiene (backlog 2026-08-23): z.string().url() accepts
// userinfo URLs, so `https://user:pass@host/v1` could be stored in the policy
// jsonb, echoed back on GET, and copied into an audit row. Reject at the WRITE
// path; the READ path stays lenient by design (8A).
describe("modelPolicySchemaStrict rejects credentials embedded in provider.baseUrl", () => {
  it("rejects user:pass@ userinfo, naming provider.baseUrl", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "byok",
      provider: { kind: "openai-compat", baseUrl: "https://user:pass@gw.internal/v1" },
      models: { interface: "a", engine: "b" },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.path).toEqual(["provider", "baseUrl"]);
      expect(r.error.issues[0]?.message).toMatch(/credentials/i);
    }
  });

  it("rejects a bare username too (user@host)", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "byok",
      provider: { kind: "openai-compat", baseUrl: "https://token@gw.internal/v1" },
      models: { interface: "a", engine: "b" },
    });
    expect(r.success).toBe(false);
  });

  it("still accepts a plain https baseUrl", () => {
    const r = modelPolicySchemaStrict.safeParse({
      deploymentMode: "byok",
      provider: { kind: "openai-compat", baseUrl: "https://gw.internal/v1" },
      models: { interface: "a", engine: "b" },
    });
    expect(r.success).toBe(true);
  });
});
