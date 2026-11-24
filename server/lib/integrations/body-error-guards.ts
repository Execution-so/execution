/**
 * Body-level error guards for native external API calls (Slack/Linear/Jira/GitHub).
 *
 * All three fetch-based providers exhibit the same anti-pattern: HTTP 200 responses with
 * body-level error flags that the standard `res.ok` check would miss. This
 * module centralizes the body-error detection that PR #31 added inline for
 * Slack (`data.ok`), so Phase 4's external read tools (Tasks 8/9/10) and any
 * future native call can use one consistent error type.
 *
 * Handler pattern: wrap the fetch + body parse in `try`, call the appropriate
 * `*BodyOk` helper, and map any `IntegrationBodyError` thrown to a
 * `ReadToolResult` sentinel.
 *
 * GitHub is different: it uses Octokit, which throws a `RequestError` on HTTP
 * errors rather than returning a `Response`. Use `mapOctokitError(err)` instead
 * of a `*BodyOk` helper — it RETURNS an `IntegrationBodyError` rather than
 * throwing, so the handler catches Octokit's thrown error and maps it explicitly.
 */
export type ProviderName = "slack" | "linear" | "jira" | "github";

export type BodyErrorKind =
  | "not_connected"
  | "token_expired"
  | "rate_limited"
  | "missing_scope"
  | "not_found"
  | "other";

export class IntegrationBodyError extends Error {
  constructor(
    public readonly provider: ProviderName,
    public readonly kind: BodyErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "IntegrationBodyError";
  }
}

// `not_authed` is lumped with `missing_scope` (not `token_expired`) because
// the user-facing remediation is the same — reconnect Slack with the right
// scopes. Likewise `FORBIDDEN`/`AUTHENTICATION_ERROR` lump together for Linear:
// both require a reconnect.
function mapSlackError(error: string | undefined): BodyErrorKind {
  if (error === "missing_scope" || error === "not_authed") return "missing_scope";
  if (error === "invalid_auth" || error === "account_inactive" || error === "token_revoked") {
    return "token_expired";
  }
  if (error === "ratelimited") return "rate_limited";
  return "other";
}

export function slackBodyOk<T extends { ok: boolean; error?: string }>(data: T): T {
  if (!data.ok) {
    const kind = mapSlackError(data.error);
    throw new IntegrationBodyError("slack", kind, `Slack error: ${data.error || "unknown"}`);
  }
  return data;
}

// `FORBIDDEN` is lumped with `AUTHENTICATION_ERROR` → `token_expired` because
// the remediation is identical: reconnect Linear. Splitting them into
// `missing_scope` would not give the user a different action to take.
function mapLinearErrorCode(code: string | undefined): BodyErrorKind {
  if (code === "AUTHENTICATION_ERROR" || code === "FORBIDDEN") return "token_expired";
  if (code === "RATELIMITED") return "rate_limited";
  return "other";
}

interface LinearErrorShape {
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
}

export function linearBodyOk<T extends LinearErrorShape>(data: T): T {
  if (data.errors && data.errors.length > 0) {
    const first = data.errors[0];
    const kind = mapLinearErrorCode(first.extensions?.code);
    throw new IntegrationBodyError("linear", kind, `Linear error: ${first.message}`);
  }
  return data;
}

interface JiraErrorShape {
  errorMessages?: string[];
}

// HTTP status is checked BEFORE body `errorMessages` because the canonical
// auth/permission/rate signal lives in the status code; body messages are a
// fallback for 200-OK responses that carry semantic errors (e.g. bad JQL).
export function jiraBodyOk<T>(res: Response, data: T): T {
  if (res.status === 401) {
    throw new IntegrationBodyError("jira", "token_expired", "Jira authentication failed");
  }
  if (res.status === 403) {
    throw new IntegrationBodyError("jira", "missing_scope", "Jira permission denied");
  }
  if (res.status === 429) {
    throw new IntegrationBodyError("jira", "rate_limited", "Jira rate limit hit");
  }
  const errData = data as JiraErrorShape;
  if (errData.errorMessages && errData.errorMessages.length > 0) {
    throw new IntegrationBodyError("jira", "other", `Jira error: ${errData.errorMessages.join("; ")}`);
  }
  return data;
}

// GitHub uses Octokit (@octokit/rest), which throws a RequestError on HTTP
// errors rather than returning a fetch Response. This converter accepts the
// thrown error, duck-types `err.status` defensively (no instanceof check —
// the error may cross a dynamic-import or bundling boundary), and returns a
// typed IntegrationBodyError. The handler catches Octokit's throw, calls this,
// then maps `.kind` to the ReadToolResult envelope.
export function mapOctokitError(err: unknown): IntegrationBodyError {
  const status =
    typeof (err as Record<string, unknown>)?.status === "number"
      ? ((err as Record<string, unknown>).status as number)
      : undefined;

  const message =
    typeof (err as Record<string, unknown>)?.message === "string"
      ? ((err as Record<string, unknown>).message as string)
      : "GitHub request failed";

  if (status === 401) {
    return new IntegrationBodyError(
      "github",
      "token_expired",
      "GitHub authentication failed — reconnect GitHub App on /integrations",
    );
  }

  if (status === 429) {
    return new IntegrationBodyError("github", "rate_limited", "GitHub rate limit hit");
  }

  if (status === 403) {
    // Read the rate-limit header defensively: value may be a string "0" or
    // the number 0 depending on Octokit version. Compare both.
    const remaining = (err as { response?: { headers?: Record<string, unknown> } })?.response
      ?.headers?.["x-ratelimit-remaining"];
    if (remaining === "0" || remaining === 0) {
      return new IntegrationBodyError("github", "rate_limited", "GitHub rate limit hit");
    }
    return new IntegrationBodyError(
      "github",
      "missing_scope",
      "GitHub permission denied — check GitHub App installation scopes",
    );
  }

  if (status === 404) {
    // Private/inaccessible repos also surface as 404 (zero leakage).
    return new IntegrationBodyError(
      "github",
      "not_found",
      "GitHub resource not found or inaccessible",
    );
  }

  return new IntegrationBodyError("github", "other", `GitHub error: ${message}`);
}
