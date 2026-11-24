import { describe, it, expect } from "vitest";
import {
  slackBodyOk,
  linearBodyOk,
  jiraBodyOk,
  mapOctokitError,
  IntegrationBodyError,
} from "./body-error-guards";

describe("slackBodyOk", () => {
  it("returns data unchanged when ok=true", () => {
    const data = { ok: true, channels: [{ id: "C1", name: "alerts" }] };
    expect(slackBodyOk(data)).toBe(data);
  });

  it("throws IntegrationBodyError(missing_scope) for ok=false + missing_scope", () => {
    // Sanity check: verify the throw is an actual IntegrationBodyError instance
    // somewhere in the suite. Other cases use objectContaining for brevity.
    expect(() => slackBodyOk({ ok: false, error: "missing_scope" })).toThrow(IntegrationBodyError);
    expect(() => slackBodyOk({ ok: false, error: "missing_scope" })).toThrow(
      expect.objectContaining({ provider: "slack", kind: "missing_scope" }),
    );
  });

  it("throws IntegrationBodyError(missing_scope) for ok=false + not_authed (lumped with missing_scope per PR-31 UX rationale)", () => {
    expect(() => slackBodyOk({ ok: false, error: "not_authed" })).toThrow(
      expect.objectContaining({ kind: "missing_scope", provider: "slack" }),
    );
  });

  it("throws IntegrationBodyError(token_expired) for ok=false + invalid_auth", () => {
    expect(() => slackBodyOk({ ok: false, error: "invalid_auth" })).toThrow(
      expect.objectContaining({ provider: "slack", kind: "token_expired" }),
    );
  });

  it("throws IntegrationBodyError(rate_limited) for ok=false + ratelimited", () => {
    expect(() => slackBodyOk({ ok: false, error: "ratelimited" })).toThrow(
      expect.objectContaining({ provider: "slack", kind: "rate_limited" }),
    );
  });

  it("throws IntegrationBodyError(other) for unknown ok=false error", () => {
    expect(() => slackBodyOk({ ok: false, error: "weird_thing" })).toThrow(
      expect.objectContaining({
        provider: "slack",
        kind: "other",
        message: expect.stringContaining("weird_thing"),
      }),
    );
  });
});

describe("linearBodyOk", () => {
  it("returns data unchanged when no errors", () => {
    const data = { data: { issues: { nodes: [] } } };
    expect(linearBodyOk(data)).toBe(data);
  });

  it("throws IntegrationBodyError(token_expired) for AUTHENTICATION_ERROR", () => {
    expect(() =>
      linearBodyOk({ errors: [{ message: "auth", extensions: { code: "AUTHENTICATION_ERROR" } }] }),
    ).toThrow(expect.objectContaining({ provider: "linear", kind: "token_expired" }));
  });

  it("throws IntegrationBodyError(token_expired) for FORBIDDEN (lumped with AUTHENTICATION_ERROR)", () => {
    expect(() =>
      linearBodyOk({ errors: [{ message: "no perm", extensions: { code: "FORBIDDEN" } }] }),
    ).toThrow(expect.objectContaining({ kind: "token_expired", provider: "linear" }));
  });

  it("throws IntegrationBodyError(rate_limited) for RATELIMITED", () => {
    expect(() =>
      linearBodyOk({ errors: [{ message: "rl", extensions: { code: "RATELIMITED" } }] }),
    ).toThrow(expect.objectContaining({ provider: "linear", kind: "rate_limited" }));
  });

  it("throws IntegrationBodyError(other) for unrecognized error code", () => {
    expect(() =>
      linearBodyOk({ errors: [{ message: "weird", extensions: { code: "WEIRD" } }] }),
    ).toThrow(expect.objectContaining({ provider: "linear", kind: "other" }));
  });
});

describe("jiraBodyOk", () => {
  const mkRes = (status: number) => new Response("", { status });

  it("returns data unchanged for 200 + no errorMessages", () => {
    const data = { issues: [] };
    expect(jiraBodyOk(mkRes(200), data)).toBe(data);
  });

  it("throws IntegrationBodyError(token_expired) for 401", () => {
    expect(() => jiraBodyOk(mkRes(401), {})).toThrow(
      expect.objectContaining({ provider: "jira", kind: "token_expired" }),
    );
  });

  it("throws IntegrationBodyError(missing_scope) for 403", () => {
    expect(() => jiraBodyOk(mkRes(403), {})).toThrow(
      expect.objectContaining({ provider: "jira", kind: "missing_scope" }),
    );
  });

  it("throws IntegrationBodyError(other) for errorMessages array on 200", () => {
    expect(() => jiraBodyOk(mkRes(200), { errorMessages: ["bad jql"] })).toThrow(
      expect.objectContaining({
        provider: "jira",
        kind: "other",
        message: expect.stringContaining("bad jql"),
      }),
    );
  });
});

describe("mapOctokitError", () => {
  it("returns token_expired for status 401", () => {
    const result = mapOctokitError({ status: 401 });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("token_expired");
  });

  it("returns rate_limited for status 403 with x-ratelimit-remaining: '0'", () => {
    const result = mapOctokitError({
      status: 403,
      response: { headers: { "x-ratelimit-remaining": "0" } },
    });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("rate_limited");
  });

  it("returns rate_limited for status 403 with x-ratelimit-remaining: 0 (numeric)", () => {
    // Some Octokit versions surface the header as a number, not a string —
    // mapOctokitError compares both, so pin the numeric path too.
    const result = mapOctokitError({
      status: 403,
      response: { headers: { "x-ratelimit-remaining": 0 } },
    });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("rate_limited");
  });

  it("returns rate_limited for status 429", () => {
    const result = mapOctokitError({ status: 429 });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("rate_limited");
  });

  it("returns missing_scope for status 403 with nonzero x-ratelimit-remaining", () => {
    const result = mapOctokitError({
      status: 403,
      response: { headers: { "x-ratelimit-remaining": "57" } },
    });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("missing_scope");
  });

  it("returns missing_scope for status 403 with no response headers", () => {
    const result = mapOctokitError({ status: 403 });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("missing_scope");
  });

  it("returns not_found for status 404", () => {
    const result = mapOctokitError({ status: 404 });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("not_found");
  });

  it("returns other for status 500", () => {
    const result = mapOctokitError({ status: 500 });
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("other");
  });

  it("returns other when error has no status (e.g. plain Error)", () => {
    const result = mapOctokitError(new Error("boom"));
    expect(result.provider).toBe("github");
    expect(result.kind).toBe("other");
  });
});
