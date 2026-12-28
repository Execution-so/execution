import type { ToolContext, ReadToolResult } from "../tools/types";
import { getIntegrationByType } from "../../../storage";
import { getFreshCredentials } from "../../integrations/fresh-credentials";
import { linearBodyOk, IntegrationBodyError } from "../../integrations/body-error-guards";

export interface SearchLinearIssuesInput {
  filter?: {
    teamId?: string;
    state?: string;
    assigneeId?: string;
    updatedSince?: string;
    projectName?: string;
  };
  query?: string;
  limit?: number;
}

export interface LinearIssueRow {
  id: string;
  identifier: string;
  title: string;
  state: string;
  assigneeName: string | null;
  projectName: string | null;
  priority: number | null;
  updatedAt: string;
  url: string;
}

export type SearchLinearIssuesOutput = ReadToolResult<LinearIssueRow[]> & {
  unmatchedIdentifiers?: string[];
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

// Linear treats a string of identifiers as one fuzzy search. Only switch to
// structured filters when the entire query is a list of issue identifiers.
function issueList(term: string) {
  const parts = term.toUpperCase().split(/[\s,;]+(?:AND\s+)?/);
  if (parts.length < 2) return;
  const identifiers = Array.from(new Set(parts));
  const teams = new Map<string, number[]>();
  for (const identifier of identifiers) {
    const match = /^([A-Z][A-Z0-9]*)-([1-9]\d*)$/.exec(identifier);
    if (!match || Number(match[2]) > 2_147_483_647) return;
    const [, key, number] = match;
    const numbers = teams.get(key) ?? [];
    numbers.push(Number(number));
    teams.set(key, numbers);
  }
  const or = Array.from(teams, ([key, numbers]) => ({
    team: { key: { eq: key } }, number: { in: numbers },
  }));
  return { identifiers, filter: { or } };
}

const NODES = `
      nodes {
        id
        identifier
        title
        state { name }
        assignee { name }
        project { name }
        priority
        updatedAt
        url
      }`;

// Linear's `issues` field takes no text argument (sending `query` is a 400 on
// every call); text search is its own field, `searchIssues(term:)`. The list
// is most recently updated first; Linear's default is creation order.
const LIST_QUERY = `
  query List($filter: IssueFilter, $first: Int) {
    issues(filter: $filter, first: $first, orderBy: updatedAt) {${NODES}
      pageInfo { hasNextPage }
    }
  }
`;
const SEARCH_QUERY = `
  query Search($filter: IssueFilter, $term: String!, $first: Int) {
    searchIssues(filter: $filter, term: $term, first: $first) {${NODES}
    }
  }
`;

export async function searchLinearIssues(
  input: SearchLinearIssuesInput,
  ctx: ToolContext,
): Promise<SearchLinearIssuesOutput> {
  const integration = await getIntegrationByType(ctx.workspaceId, "linear");
  if (!integration || integration.status !== "active") {
    return {
      status: "unavailable",
      reason: "Linear is not connected to this workspace. Connect it in Settings → Integrations.",
    };
  }

  const term = input.query?.trim();
  const list = term ? issueList(term) : undefined;
  if (list && list.identifiers.length > MAX_LIMIT) {
    return { status: "unavailable", reason: `Split Linear lookups into groups of at most ${MAX_LIMIT} identifiers.` };
  }
  const limit = Math.min(Math.max(input.limit ?? list?.identifiers.length ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  try {
    // Renews the access token when it is about to expire, the same way the
    // hourly sync does.
    const creds = await getFreshCredentials(integration);
    if (!creds) {
      return { status: "unavailable", reason: "Reconnect Linear on /integrations to refresh credentials." };
    }

    const searchText = Boolean(term && !list);
    // Fetch every requested key before applying an explicit output limit.
    // Linear orders by update time, which can differ from the requested order.
    const variables: Record<string, unknown> = { first: list?.identifiers.length ?? limit };
    if (searchText) variables.term = term;

    if (input.filter) {
      const f: Record<string, unknown> = {};
      if (input.filter.teamId) f.team = { id: { eq: input.filter.teamId } };
      if (input.filter.state) f.state = { type: { eq: input.filter.state } };
      if (input.filter.assigneeId) f.assignee = { id: { eq: input.filter.assigneeId } };
      if (input.filter.updatedSince) f.updatedAt = { gte: input.filter.updatedSince };
      const projectName = input.filter.projectName?.trim();
      if (projectName) f.project = { name: { containsIgnoreCase: projectName } };
      if (Object.keys(f).length > 0) variables.filter = f;
    }
    if (list) {
      variables.filter = variables.filter ? { and: [variables.filter, list.filter] } : list.filter;
    }

    // COMPOSIO_SWAP_POINT: native Linear GraphQL today.
    // D5 codex finding #6: Linear OAuth tokens need the `Bearer ` prefix in the
    // Authorization header — matches the existing pattern in linear-executor.ts:72.
    const res = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: searchText ? SEARCH_QUERY : LIST_QUERY, variables }),
    });

    let body: any = {};
    try {
      body = await res.json();
    } catch {
      // Plain-text or empty body — keep body = {}
    }
    // Body errors first: Linear sends GraphQL validation, auth and rate-limit
    // errors with a non-200 status, and the reason lives only in the body.
    const json = linearBodyOk(body) as {
      data?: { issues?: { nodes: any[]; pageInfo?: { hasNextPage: boolean } }; searchIssues?: { nodes: any[] } };
    };
    if (!res.ok) {
      console.error(`[Pace] Linear search HTTP ${res.status}`);
      return { status: "unavailable", reason: `Linear API returned ${res.status}.` };
    }

    const nodes = searchText ? json.data?.searchIssues?.nodes : json.data?.issues?.nodes;
    if (!Array.isArray(nodes)) {
      return { status: "unavailable", reason: "Linear returned an incomplete issue response. Retry the lookup." };
    }
    const data: LinearIssueRow[] = nodes.map((i: any) => ({
      id: i.id,
      identifier: i.identifier,
      title: i.title,
      state: i.state?.name ?? "Unknown",
      assigneeName: i.assignee?.name ?? null,
      projectName: i.project?.name ?? null,
      priority: typeof i.priority === "number" ? i.priority : null,
      updatedAt: i.updatedAt ?? "",
      url: i.url ?? "",
    }));

    if (list) {
      const byKey = new Map(data.map(issue => [issue.identifier, issue]));
      const matches = list.identifiers.flatMap(key => byKey.get(key) ?? []);
      const result: SearchLinearIssuesOutput = { status: "ok", data: matches.slice(0, limit) };
      if (json.data?.issues?.pageInfo?.hasNextPage !== false) {
        result.truncation = { returned: result.data.length, hint: "Linear returned an incomplete page. Retry unresolved IDs separately." };
        return result;
      }
      const unmatched = list.identifiers.filter(key => !byKey.has(key));
      if (unmatched.length) result.unmatchedIdentifiers = unmatched;
      if (matches.length > limit) {
        result.truncation = { returned: result.data.length, hint: `Matched ${matches.length} issues. Increase the limit to see all matches.` };
      }
      return result;
    }

    const result: SearchLinearIssuesOutput = { status: "ok", data };
    if (data.length >= limit) {
      result.truncation = {
        returned: data.length,
        hint: `Returned ${data.length} issues (cap). Narrow filters or query to see fewer.`,
      };
    }
    return result;
  } catch (err) {
    if (err instanceof IntegrationBodyError) {
      console.error(`[Pace] Linear body error (${err.kind}): ${err.message}`);
      if (err.kind === "token_expired") {
        return { status: "unavailable", reason: "Reconnect Linear on /integrations to refresh credentials." };
      }
      if (err.kind === "missing_scope") {
        // Currently unreachable — `mapLinearErrorCode` lumps FORBIDDEN into token_expired.
        // Kept as defense-in-depth in case the mapping is split in a future iteration.
        return { status: "unavailable", reason: "Linear permission denied. Reconnect Linear with the right scopes." };
      }
      return { status: "unavailable", reason: err.message };
    }
    throw err;
  }
}
