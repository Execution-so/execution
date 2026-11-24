// Wire contract for shared reports: pull requests by Key Result, frozen when a
// share link is made and read without signing in. One file for the server
// (server/lib/shared-report.ts) and the client, so the two cannot drift.
// Spec: docs/superpowers/specs/2026-11-11-the-bridge.md

export const SHARE_DAYS = 30;
/** Live links one workspace can hold at a time. */
export const SHARE_MAX_LIVE = 20;
/** The page a link opens. The token goes after the "#", which browsers never send to a server. */
export const SHARED_REPORT_PATH = "/shared-report";

export interface SharedReportPullRequest {
  repo: string; // "owner/name"
  number: number;
  title: string;
  state: "open" | "merged";
}

export interface SharedReportKeyResult {
  title: string;
  planName: string;
  status: string; // key_results.status
  pullRequests: SharedReportPullRequest[];
}

/**
 * What a link shows. Stored whole when the link is made, so nothing that
 * changes in the workspace later reaches a person holding the link. It names
 * no author and carries no address: a pull request is its title and number.
 */
export interface SharedReport {
  workspaceName: string;
  sharedBy: string;
  createdAt: string; // ISO
  expiresAt: string; // ISO
  windowDays: number;
  /** Pull requests in the window. More than the lists hold when the workspace has over 500. */
  total: number;
  /** Key Results of live plans, each with the pull requests placed under it. */
  keyResults: SharedReportKeyResult[];
  /** Pull requests under no Key Result, placed there or not placed yet. */
  unlinked: SharedReportPullRequest[];
}

/** A link as its workspace lists it. The token is not here: it is shown once, when the link is made. */
export interface SharedReportLink {
  id: string;
  sharedBy: string;
  createdAt: string; // ISO
  expiresAt: string; // ISO
}

export interface SharedReportCreated extends SharedReportLink {
  token: string;
}
