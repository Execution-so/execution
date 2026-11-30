// A pull request that names a task key links to that task and moves it (spec
// "GitHub", D2). The webhook and the polling sync both call
// recordPullRequestTask with the row they just stored and the state stored
// before it, so a task moves once per real pull request change.
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../../db";
import { githubPullRequests, teams } from "@shared/schema";
import { formatTaskKey } from "@shared/tasks";
import { createAuditLog } from "../../storage";
import { getTaskByKeyInWorkspace, getTaskInWorkspace, updateTaskInWorkspace } from "./storage";

type PrState = "open" | "merged" | "closed";

// The title only as written in upper case; the branch in any case. No letter
// right before the key, so "XENGAB-1" never reads as "ENGAB-1".
const TITLE_KEY = /(?<![A-Za-z])([A-Z]{1,5})-(\d+)/g;
const BRANCH_KEY = /(?<![A-Za-z])([A-Za-z]{1,5})-(\d+)/g;

/** Task keys named by a pull request, title matches first, known team keys only. */
export function findTaskKeys(title: string, branch: string | null, teamKeys: Set<string>): string[] {
  const out: string[] = [];
  const scan = (text: string, re: RegExp) => {
    for (const m of Array.from(text.matchAll(re))) {
      const teamKey = m[1].toUpperCase();
      const key = formatTaskKey(teamKey, Number(m[2]));
      if (teamKeys.has(teamKey) && !out.includes(key)) out.push(key);
    }
  };
  scan(title, TITLE_KEY);
  if (branch) scan(branch, BRANCH_KEY);
  return out;
}

export async function workspaceTeamKeys(workspaceId: string): Promise<Set<string>> {
  const rows = await db
    .select({ taskKey: teams.taskKey })
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), isNotNull(teams.taskKey)));
  return new Set(rows.map((r) => r.taskKey!));
}

/**
 * Link and move the task a pull request names. Moves status only when the
 * link is first made or the state changed from `previousState`. Returns the
 * task id it linked or moved, or null.
 */
export async function applyPullRequestToTask(input: {
  workspaceId: string;
  title: string;
  headBranch: string | null;
  openedAt: Date;
  state: PrState;
  previousState: PrState | null;
  linkedTaskId: string | null;
  /** Head branch in another repository (a fork). Anyone can open one, so it never moves a task to In progress. */
  fromFork: boolean;
  /** The workspace's team keys, when the caller already read them. */
  teamKeys?: Set<string>;
}): Promise<string | null> {
  const { workspaceId, state } = input;
  let task;
  if (input.linkedTaskId) {
    if (state === input.previousState) return null;
    task = await getTaskInWorkspace(input.linkedTaskId, workspaceId);
  } else {
    // Several keys: only the first is linked and moved.
    const [key] = findTaskKeys(input.title, input.headBranch, input.teamKeys ?? (await workspaceTeamKeys(workspaceId)));
    if (!key) return null;
    task = await getTaskByKeyInWorkspace(workspaceId, key);
    // An old pull request naming a reused key (say from Jira) never links.
    if (task && input.openedAt < task.createdAt) return null;
  }
  if (!task) return null;

  const to =
    state === "merged" && task.status !== "cancelled" && task.status !== "done"
      ? "done"
      : state === "open" && !input.fromFork && (task.status === "backlog" || task.status === "todo")
        ? "in_progress"
        : null;
  if (to) {
    const result = await updateTaskInWorkspace(task.id, workspaceId, { status: to });
    if (result && result.before.status !== result.after.status) {
      await createAuditLog({
        workspaceId,
        action: "task.status_changed",
        entityType: "task",
        entityId: task.id,
        metadata: { from: result.before.status, to: result.after.status, source: "github" },
      });
    }
  }
  return task.id;
}

/**
 * The task step after a pull request row is stored: apply it, and set the
 * row's taskId when it had none. Logs and never throws, so a task problem
 * never breaks the webhook or the sync.
 */
export async function recordPullRequestTask(
  row: {
    workspaceId: string;
    repoFullName: string;
    number: number;
    title: string;
    headBranch: string | null;
    openedAt: Date;
    state: PrState;
    fromFork: boolean;
  },
  stored: { state: PrState; taskId: string | null } | undefined,
  teamKeys?: Set<string>,
): Promise<void> {
  try {
    const taskId = await applyPullRequestToTask({
      workspaceId: row.workspaceId,
      title: row.title,
      headBranch: row.headBranch,
      openedAt: row.openedAt,
      state: row.state,
      previousState: stored?.state ?? null,
      linkedTaskId: stored?.taskId ?? null,
      fromFork: row.fromFork,
      teamKeys,
    });
    if (taskId && !stored?.taskId) {
      await db
        .update(githubPullRequests)
        .set({ taskId })
        .where(
          and(
            eq(githubPullRequests.workspaceId, row.workspaceId),
            eq(githubPullRequests.repoFullName, row.repoFullName),
            eq(githubPullRequests.number, row.number),
            isNull(githubPullRequests.taskId),
          ),
        );
    }
  } catch (err) {
    console.error("[tasks] pull request task step failed", row.repoFullName, row.number, err);
  }
}
