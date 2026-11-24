import { isCloud } from "../../test-support/edition";
// server/lib/onboarding/metric-resolver.test.ts
// Unit tests for resolveMetric — the deps (candidateActions/phase1/phase2) are
// injected so no model call or network hit happens. getComposioClient and
// composioUserId are vi.mocked; the raw execute envelope is driven by execMock.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveMetric, redactAndCap } from "./metric-resolver";
import type { MetricReadContract } from "./metric-guard";

const execMock = vi.fn();
vi.mock("../integrations/composio/client", () => ({
  getComposioClient: () => ({ tools: { execute: execMock } }),
}));
vi.mock("../integrations/composio/user-id", () => ({ composioUserId: () => "u" }));

const C: MetricReadContract = {
  metricKey: "wau",
  metricPhrase: "WAU",
  expectedUnit: "count",
  expectedAggregation: "rolling",
  expectedWindow: "7d",
};

const deps = (over: Record<string, unknown> = {}) => ({
  candidateActions: [{ name: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID" }],
  phase1: vi.fn().mockResolvedValue({
    composioActionName: "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID",
    arguments: { q: 1 },
    usage: { promptTokens: 10, completionTokens: 5 },
  }),
  phase2: vi.fn().mockResolvedValue({
    responsePath: "results[0][0]",
    measuresMetric: true,
    unit: "count",
    aggregation: "rolling",
    window: "7d",
    usage: { promptTokens: 10, completionTokens: 5 },
  }),
  deadlineMs: 6000,
  ...over,
});

// Block body (NOT an expression arrow) — an arrow returning mockReset()'s spy is
// registered by vitest as a per-test cleanup callback and surfaces as a spurious
// unhandled rejection after mockRejectedValue. See MEMORY.md.
beforeEach(() => {
  execMock.mockReset();
});

describe("resolveMetric", () => {
  it.runIf(isCloud)("validated → ok with value + provenance + usage summing phase1+phase2", async () => {
    execMock.mockResolvedValue({ successful: true, data: { results: [[1240]] } });
    const r = await resolveMetric("ws", "posthog", C, deps());
    expect(r).toMatchObject({ ok: true, value: 1240, confidence: "validated" });
    // phase1 usage (10+5) + phase2 usage (10+5) = (20, 10)
    expect(r).toMatchObject({ usage: { promptTokens: 20, completionTokens: 10 } });
  });

  it.runIf(isCloud)("contract unconfirmed → provisional, usage included", async () => {
    execMock.mockResolvedValue({ successful: true, data: { results: [[1240]] } });
    const r = await resolveMetric(
      "ws",
      "posthog",
      C,
      deps({
        phase2: vi.fn().mockResolvedValue({
          responsePath: "results[0][0]",
          measuresMetric: true,
          unit: "count",
          usage: { promptTokens: 10, completionTokens: 5 },
        }),
      }),
    );
    expect(r).toMatchObject({ ok: true, confidence: "provisional" });
    expect(r).toMatchObject({ usage: { promptTokens: 20, completionTokens: 10 } });
  });

  it.runIf(isCloud)("pointed path not a finite scalar → non_scalar gap, usage from phase1+phase2", async () => {
    execMock.mockResolvedValue({ successful: true, data: { results: [] } });
    const r = await resolveMetric("ws", "posthog", C, deps());
    expect(r).toMatchObject({ ok: false, reason: "non_scalar" });
    // phase1 ran, phase2 ran before guard — usage still accumulated
    expect(r).toMatchObject({ usage: { promptTokens: 20, completionTokens: 10 } });
  });

  it.runIf(isCloud)("403 envelope → scope gap, usage from phase1 only (no phase2 call)", async () => {
    execMock.mockResolvedValue({
      successful: false,
      data: { status_code: 403, message: "permission_denied" },
    });
    const r = await resolveMetric("ws", "posthog", C, deps());
    expect(r).toMatchObject({ ok: false, reason: "scope" });
    // phase1 ran (10+5), phase2 did NOT run → usage is phase1 only
    expect(r).toMatchObject({ usage: { promptTokens: 10, completionTokens: 5 } });
  });

  it("no candidate actions → not_found, no model calls, usage zeros", async () => {
    const d = deps({ candidateActions: [] });
    const r = await resolveMetric("ws", "posthog", C, d);
    expect(r).toMatchObject({ ok: false, reason: "not_found" });
    expect(r).toMatchObject({ usage: { promptTokens: 0, completionTokens: 0 } });
    expect(d.phase1).not.toHaveBeenCalled();
  });

  it("phase1 picks an action outside the candidate set → unsupported, usage from phase1", async () => {
    const r = await resolveMetric(
      "ws",
      "posthog",
      C,
      deps({ phase1: vi.fn().mockResolvedValue({ composioActionName: "EVIL", arguments: {}, usage: { promptTokens: 10, completionTokens: 5 } }) }),
    );
    expect(r).toMatchObject({ ok: false, reason: "unsupported" });
    expect(r).toMatchObject({ usage: { promptTokens: 10, completionTokens: 5 } });
  });

  it("execute throws / deadline → execution_error, usage from phase1", async () => {
    execMock.mockRejectedValue(new Error("net"));
    const r = await resolveMetric("ws", "posthog", C, deps());
    expect(r).toMatchObject({ ok: false, reason: "execution_error" });
    expect(r).toMatchObject({ usage: { promptTokens: 10, completionTokens: 5 } });
  });
});

// --------------------------------------------------------------------------
// redactAndCap — focused unit tests for the redaction/size-cap helper
// --------------------------------------------------------------------------

describe("redactAndCap", () => {
  it("1. nested secret is redacted (the bug: token deep inside data is not leaked)", () => {
    const input = { data: { auth: { token: "sk-live-SECRET" } } };
    const result = redactAndCap(input) as Record<string, unknown>;
    const data = result.data as Record<string, unknown>;
    const auth = data.auth as Record<string, unknown>;
    expect(auth.token).toBe("[redacted]");
  });

  it("2. top-level secret is still redacted (regression)", () => {
    const result = redactAndCap({ apiKey: "x" }) as Record<string, unknown>;
    expect(result.apiKey).toBe("[redacted]");
  });

  it("3a. deeply-nested giant string is bounded (>2000 chars)", () => {
    const longStr = "x".repeat(3000);
    // 8 levels deep: l1.l2.l3.l4.l5.l6.l7.l8
    const deep = { l1: { l2: { l3: { l4: { l5: { l6: { l7: { l8: longStr } } } } } } } };
    const result = redactAndCap(deep);
    // Traverse whatever is returned — at some level it must be bounded, NOT the raw 3000-char string
    const raw = JSON.stringify(result);
    expect(raw).not.toContain("x".repeat(2001));
  });

  it("3b. node beyond MAX_DEPTH returns sentinel string, not raw object", () => {
    // Build a 10-level deep object — beyond MAX_DEPTH (8)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let deep: any = { value: "leaf" };
    for (let i = 0; i < 10; i++) deep = { nested: deep };
    const result = redactAndCap(deep);
    // Somewhere in the result there should be the truncated sentinel, not the raw leaf
    const raw = JSON.stringify(result);
    expect(raw).toContain("[truncated: nested too deep]");
    expect(raw).not.toContain('"leaf"');
  });

  it("4a. non-secret values pass through", () => {
    const input = { count: 42, name: "foo", active: true };
    const result = redactAndCap(input) as Record<string, unknown>;
    expect(result.count).toBe(42);
    expect(result.name).toBe("foo");
    expect(result.active).toBe(true);
  });

  it("4b. long string is capped at STRING_CAP with truncation marker", () => {
    const longStr = "a".repeat(3000);
    const result = redactAndCap({ msg: longStr }) as Record<string, unknown>;
    const msg = result.msg as string;
    expect(msg.length).toBeLessThan(3000);
    expect(msg).toContain("[truncated]");
  });

  it("4c. long array is capped at ARRAY_CAP", () => {
    const arr = Array.from({ length: 100 }, (_, i) => i);
    const result = redactAndCap({ items: arr }) as Record<string, unknown>;
    expect((result.items as unknown[]).length).toBeLessThanOrEqual(50);
  });

  it("5. purity — input object is not mutated", () => {
    const input = { apiKey: "sk-secret", data: { count: 10 } };
    const inputCopy = JSON.parse(JSON.stringify(input));
    redactAndCap(input);
    expect(input).toEqual(inputCopy);
  });
});
