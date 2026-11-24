import { z } from "zod";

/** Per-workspace model policy (stored in workspaces.model_policy jsonb).
 *  T6 uses only the anthropic/BYOK slice; T9 activates provider.kind/baseUrl/models.
 *
 *  Two variants, one shape (8A):
 *  - modelPolicySchema (below, NO .strict()) - READ path. zod's default object
 *    behavior STRIPS unknown keys, so a policy written by a NEWER deploy still
 *    parses on an older one. .strict() here would null-parse future policies and
 *    silently revert sovereign workspaces to the platform provider - the leak class
 *    the deploymentMode guard exists to prevent.
 *  - modelPolicySchemaStrict - WRITE path (PUT route only). Rejects unknown keys
 *    (admin typos) AND enforces the cross-field rule (11A). */
export const modelPolicySchema = z.object({
  deploymentMode: z.enum(["saas", "byok", "sovereign"]).default("saas"),
  provider: z
    .object({
      kind: z.enum(["anthropic", "openai-compat"]).default("anthropic"),
      baseUrl: z.string().url().nullable().default(null),
    })
    .default({}),
  models: z
    .object({
      interface: z.string().min(1).nullable().default(null),
      engine: z.string().min(1).nullable().default(null),
    })
    .default({}),
});

// .strict() only guards the level it is called on, so the nested objects need
// their own. Without this a typo like `baseUrI` (capital i) passes the write
// path and is silently stripped, leaving the admin with a policy they did not
// write and no error explaining why.
const strictNested = z.object({
  deploymentMode: modelPolicySchema.shape.deploymentMode,
  provider: z
    .object({
      kind: z.enum(["anthropic", "openai-compat"]).default("anthropic"),
      baseUrl: z.string().url().nullable().default(null),
    })
    .strict()
    .default({}),
  models: z
    .object({
      interface: z.string().min(1).nullable().default(null),
      engine: z.string().min(1).nullable().default(null),
    })
    .strict()
    .default({}),
});

export type ModelPolicy = z.infer<typeof modelPolicySchema>;

/** Shared by the write rule and the two dial-out guards (factory + key ping). */
export const SOVEREIGN_NEEDS_OPENAI_COMPAT =
  'deploymentMode "sovereign" requires kind "openai-compat" with your own provider.baseUrl - kind "anthropic" always dials api.anthropic.com';

// The write path makes destination-leaking combinations UNREPRESENTABLE rather
// than papering over them at dial-out time. Each rule below exists because some
// other part of the system already treats the field as destination-bearing.
export const modelPolicySchemaStrict = strictNested.strict().superRefine((p, ctx) => {
  // 11A: an openai-compat provider with no model ids would resolve to Claude alias
  // ids and 404 on every request, with the least diagnosable symptom possible.
  if (p.provider.kind === "openai-compat" && (!p.models.interface || !p.models.engine)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["models"],
      message: "openai-compat provider requires BOTH models.interface and models.engine",
    });
  }
  // T9 Critical 1: the Anthropic client is constructed with no baseURL, so it
  // always dials api.anthropic.com (or the operator's ANTHROPIC_BASE_URL).
  // Accepting a baseUrl here would echo back on GET and count as a destination
  // change on write, so an admin would believe a perimeter is in effect that
  // nothing enforces - the traffic still leaves it. There is no tested
  // Anthropic-gateway path, and shipping one untested is worse than declining
  // the configuration: a gateway inside the customer's perimeter is declared
  // with kind:"openai-compat", which the T8 conformance suite covers end to end.
  if (p.provider.kind === "anthropic" && p.provider.baseUrl !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["provider", "baseUrl"],
      message:
        'provider.baseUrl is only supported with kind "openai-compat" - an anthropic policy always dials api.anthropic.com',
    });
  }
  // T9 Important 2: openai-compat with a null baseUrl resolves to the OpenAI SDK
  // default (api.openai.com). That is exactly right for a BYOK-OpenAI customer,
  // and exactly wrong for a workspace whose whole declaration is "my traffic
  // never leaves my perimeter" - so the rule is scoped to sovereign only.
  if (p.provider.kind === "openai-compat" && p.deploymentMode === "sovereign" && !p.provider.baseUrl) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["provider", "baseUrl"],
      message:
        'deploymentMode "sovereign" requires an explicit provider.baseUrl - without one the request goes to the provider default (api.openai.com)',
    });
  }
  // F4 E3 (Sohaib, 2026-09-22): the anthropic kind always dials api.anthropic.com
  // (Critical 1 above), so "sovereign" on it names a perimeter nothing enforces.
  // Sovereign means the traffic stays inside; a gateway there is openai-compat.
  if (p.provider.kind === "anthropic" && p.deploymentMode === "sovereign") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["provider", "kind"],
      message: SOVEREIGN_NEEDS_OPENAI_COMPAT,
    });
  }
  // Whole-branch review hygiene: z.string().url() accepts userinfo, so
  // `https://user:pass@host/v1` would be stored in the policy jsonb, echoed on
  // GET, and copied into the audit row. The key belongs in the encrypted key
  // field, never in the URL. (`new URL` cannot throw here - .url() already
  // proved it parses.)
  if (p.provider.baseUrl && (new URL(p.provider.baseUrl).username || new URL(p.provider.baseUrl).password)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["provider", "baseUrl"],
      message:
        "provider.baseUrl must not embed credentials (user:pass@host) - put the token in the API key field; the URL is stored in plain text and echoed back",
    });
  }
});

/** READ-side parse. `invalid: true` means a non-null stored policy could not be
 *  understood even leniently - callers must FAIL CLOSED (unknown mode is not saas). */
export function parseStoredModelPolicy(raw: unknown): { policy: ModelPolicy | null; invalid: boolean } {
  if (raw == null) return { policy: null, invalid: false };
  const r = modelPolicySchema.safeParse(raw);
  return r.success ? { policy: r.data, invalid: false } : { policy: null, invalid: true };
}
