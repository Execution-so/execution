import type { ToolContext, ReadToolResult } from "../tools/types";
import { getIntegrationByType } from "../../../storage";
import { getFreshCredentials } from "../../integrations/fresh-credentials";
import { jiraBodyOk, IntegrationBodyError } from "../../integrations/body-error-guards";

export interface SearchJiraIssuesInput {
  jql: string;
  fields?: string[];
  limit?: number;
}

export interface JiraIssueRow {
  key: string;
  summary: string;
  status: string;
  assigneeName: string | null;
  priority: string | null;
  updatedAt: string;
  url: string;
}

export type SearchJiraIssuesOutput = ReadToolResult<JiraIssueRow[]>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DEFAULT_FIELDS = ["summary", "status", "assignee", "priority", "updated"];

export async function searchJiraIssues(
  input: SearchJiraIssuesInput,
  ctx: ToolContext,
): Promise<SearchJiraIssuesOutput> {
  const integration = await getIntegrationByType(ctx.workspaceId, "jira");
  if (!integration || integration.status !== "active") {
    return {
      status: "unavailable",
      reason: "Jira is not connected to this workspace. Connect it in Settings → Integrations.",
    };
  }

  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const fields = (input.fields ?? DEFAULT_FIELDS).join(",");

  try {
    // A Jira access token lasts an hour. This renews it when it is about to
    // expire, the same way the hourly sync does.
    const creds = await getFreshCredentials(integration);
    if (!creds) {
      return { status: "unavailable", reason: "Reconnect Jira on /integrations to refresh credentials." };
    }
    const cloudId = (integration.configuration as any)?.cloudId;
    if (!cloudId) {
      return { status: "unavailable", reason: "Jira cloud ID not found. Reconnect Jira on /integrations." };
    }
    // search/jql replaced the removed /rest/api/3/search (Atlassian CHANGE-2046). It returns
    // bare ids unless fields are named, and answers 400 to a JQL with no search restriction.
    const url = `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/search/jql?jql=${encodeURIComponent(input.jql)}&fields=${encodeURIComponent(fields)}&maxResults=${limit}`;
    // COMPOSIO_SWAP_POINT: today this is a native Jira API call.
    // When Composio lands, replace this fetch with a Composio client call;
    // delete the body-error helper alongside.
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${creds.access_token}`, Accept: "application/json" },
    });

    // D5 codex finding #5: don't call res.json() on non-2xx responses — Jira
    // returns plain-text "Unauthorized" for 401 etc., which would throw at the
    // json parse before jiraBodyOk gets a chance to map the status. Parse the
    // body defensively, then let jiraBodyOk inspect status + body together.
    let body: any = {};
    try {
      body = await res.json();
    } catch {
      // Plain-text or empty body — keep body = {} so jiraBodyOk operates on status.
    }
    // A 400 that carries Jira's own message (bad JQL, or no search restriction) goes to
    // jiraBodyOk below, so the model reads the reason and can retry with a corrected query.
    const jqlRejected = res.status === 400 && Array.isArray(body?.errorMessages) && body.errorMessages.length > 0;
    if (!res.ok && !jqlRejected && res.status !== 401 && res.status !== 403 && res.status !== 429) {
      console.error(`[Pace] Jira search returned HTTP ${res.status}`);
      return { status: "unavailable", reason: `Jira API returned ${res.status}. Try again in a moment.` };
    }
    const json = jiraBodyOk(res, body) as { issues: any[] };

    const baseSiteUrl = (integration.configuration as any)?.siteUrl || "";
    const data: JiraIssueRow[] = (json.issues ?? []).map((i: any) => ({
      key: i.key,
      summary: i.fields?.summary ?? "",
      status: i.fields?.status?.name ?? "Unknown",
      assigneeName: i.fields?.assignee?.displayName ?? null,
      priority: i.fields?.priority?.name ?? null,
      updatedAt: i.fields?.updated ?? "",
      url: baseSiteUrl ? `${baseSiteUrl}/browse/${i.key}` : "",
    }));

    const result: SearchJiraIssuesOutput = { status: "ok", data };
    if (data.length >= limit) {
      result.truncation = {
        returned: data.length,
        hint: `Returned ${data.length} issues (cap). Narrow JQL to see fewer.`,
      };
    }
    return result;
  } catch (err) {
    if (err instanceof IntegrationBodyError) {
      console.error(`[Pace] Jira body error (${err.kind}): ${err.message}`);
      if (err.kind === "token_expired") {
        return { status: "unavailable", reason: "Reconnect Jira on /integrations to refresh credentials." };
      }
      if (err.kind === "missing_scope") {
        return { status: "unavailable", reason: "Jira permission denied. Reconnect Jira with the right scopes." };
      }
      return { status: "unavailable", reason: err.message };
    }
    throw err;
  }
}
