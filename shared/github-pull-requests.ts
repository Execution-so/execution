// Wire contract for pull requests by Key Result. One file for the routes
// (server/routes/github-pull-requests.ts) and the client hooks
// (client/src/hooks/use-github-app.ts), so the two cannot drift.

export interface PullRequestItem {
  id: string;
  repo: string; // "owner/name"
  number: number;
  title: string;
  authorLogin: string | null;
  headBranch: string | null;
  state: "open" | "merged";
  openedAt: string; // ISO
  mergedAt: string | null; // ISO
  keyResultId: string | null;
  /** A person has placed it, under a Key Result or under none. */
  sorted: boolean;
}

export interface PullRequestKeyResult {
  id: string;
  title: string;
  planId: string;
  planName: string;
}

export interface PullRequestList {
  /** The workspace has a GitHub App installation. */
  connected: boolean;
  /** This server has a GitHub App to install. False: nobody can connect yet. */
  appConfigured: boolean;
  aiConfigured: boolean;
  /** The caller may sort: editors and above. */
  canSort: boolean;
  windowDays: number;
  pullRequests: PullRequestItem[];
  /** Pull requests inside the window, before the page limit. */
  total: number;
  /** Key Results of live plans, plus any a listed pull request already sits under. */
  keyResults: PullRequestKeyResult[];
}

export type PullRequestSyncResult =
  | { status: "synced"; count: number }
  // Read less than a minute ago, so GitHub was not asked again.
  | { status: "fresh" }
  | { status: "not_connected" };

export interface PullRequestAssignment {
  pullRequestId: string;
  /** null places it under no Key Result. */
  keyResultId: string | null;
}

export interface PullRequestSuggestion {
  pullRequestId: string;
  keyResultId: string;
  confidence: number;
}

export interface PullRequestSuggestResult {
  /** How many unsorted pull requests Pace was shown. */
  asked: number;
  /** How many more unsorted pull requests wait past that batch, for the next ask. */
  unread: number;
  suggestions: PullRequestSuggestion[];
}
