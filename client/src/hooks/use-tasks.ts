import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { apiRequest, isTrialEnded } from "@/lib/queryClient";
import { tasksCopy } from "@/lib/copy/tasks";
import { TASK_PRIORITIES, type CycleView, type TaskStatus, type TaskView } from "@shared/tasks";
import type { z } from "zod";
import type { createTaskSchema, updateTaskSchema } from "@shared/tasks";
import type { TaskComment, githubPullRequests } from "@shared/schema";

export type { TaskView, CycleView, TaskStatus };
export type TaskFilters = {
  teamId?: string;
  status?: TaskStatus[];
  assigneeId?: string;
  /** current, none or a cycle id. */
  cycle?: string;
  /** An initiative id or none. */
  initiativeId?: string;
  completedSince?: string;
};
export type TaskPage = { items: TaskView[]; total: number };
export type TaskPatch = z.infer<typeof updateTaskSchema>;
export type NewTask = z.infer<typeof createTaskSchema>;
export type { TaskComment };
export type TaskPullRequest = typeof githubPullRequests.$inferSelect;

/** Tasks HTTP (server/routes/tasks.ts). The workspace id is in the path, so apiRequest is enough. */
const THIRTY_S = 30 * 1000;
export const TASK_PAGE = 50;

export const tasksKey = (workspaceId: string) => ["tasks", workspaceId] as const;
const listKey = (ws: string, f: TaskFilters) => ["tasks", ws, "list", f] as const;
const taskKey = (ws: string, key: string) => ["tasks", ws, "task", key] as const;

const base = (ws: string) => `/api/workspaces/${ws}`;
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;

function query(f: TaskFilters, limit: number, offset: number) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") p.set(k, Array.isArray(v) ? v.join(",") : v);
  p.set("limit", String(limit));
  p.set("offset", String(offset));
  return p.toString();
}

/** A team board needs its team; an initiative's own list (no status filter) spans every team. */
const runs = (f: TaskFilters) => !!f.teamId || (!!f.initiativeId && !f.status);

/** Task status drives initiative progress, so every task write refreshes the initiative queries too. */
const refresh = (qc: QueryClient, ws: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: tasksKey(ws) }),
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`/api/workspaces/${ws}/initiatives`) }),
  ]);

function useWs() {
  const { currentWorkspace } = useAuth();
  return currentWorkspace?.id ?? "";
}

/** R-C: pages of 50, offset = pages loaded x 50. */
export function useTasks(filters: TaskFilters, enabled = true) {
  const ws = useWs();
  return useInfiniteQuery<TaskPage>({
    queryKey: listKey(ws, filters),
    enabled: !!ws && runs(filters) && enabled,
    staleTime: THIRTY_S,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      data<TaskPage>(await apiRequest("GET", `${base(ws)}/tasks?${query(filters, TASK_PAGE, pageParam as number)}`)),
    getNextPageParam: (_last, pages) =>
      pages.length * TASK_PAGE < pages[0].total ? pages.length * TASK_PAGE : undefined,
  });
}

/** The total only (limit=0). */
export function useTaskCount(filters: TaskFilters, enabled = true) {
  const ws = useWs();
  return useQuery<number>({
    queryKey: ["tasks", ws, "count", filters],
    enabled: !!ws && runs(filters) && enabled,
    staleTime: THIRTY_S,
    queryFn: async () => (await data<TaskPage>(await apiRequest("GET", `${base(ws)}/tasks?${query(filters, 0, 0)}`))).total,
  });
}

export function useTask(key: string) {
  const ws = useWs();
  return useQuery<TaskView, Error & { status?: number }>({
    queryKey: taskKey(ws, key),
    enabled: !!ws && !!key,
    staleTime: THIRTY_S,
    retry: false,
    queryFn: async () => {
      try {
        return await data<TaskView>(await apiRequest("GET", `${base(ws)}/tasks/${key}`));
      } catch (e) {
        // apiRequest throws "404: message"; expose the code as `status`.
        const status = Number(/^(\d{3}):/.exec((e as Error).message)?.[1]) || undefined;
        throw Object.assign(e as Error, { status });
      }
    },
  });
}

export function useCreateTask() {
  const ws = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewTask) => data<TaskView>(await apiRequest("POST", `${base(ws)}/tasks`, body)),
    // A team's first task gives it a task key, which the initiative page waits for.
    onSuccess: () => Promise.all([refresh(qc, ws), qc.invalidateQueries({ queryKey: [`/api/workspaces/${ws}/teams`] })]),
  });
}

const rank = (t: TaskView) => TASK_PRIORITIES.indexOf(t.priority);
const byOrder = (a: TaskView, b: TaskView) => rank(a) - rank(b) || a.number - b.number;

function findTask(qc: QueryClient, ws: string, key: string): TaskView | undefined {
  const one = qc.getQueryData<TaskView>(taskKey(ws, key));
  if (one) return one;
  for (const [, d] of qc.getQueriesData<InfiniteData<TaskPage>>({ queryKey: ["tasks", ws, "list"] })) {
    const hit = d?.pages.flatMap((p) => p.items).find((t) => t.key === key);
    if (hit) return hit;
  }
}

/** Writes the patched task into every cached list: out of the lists it no longer fits, into the ones it now fits. */
function putInLists(qc: QueryClient, ws: string, before: TaskView, after: TaskView) {
  for (const [key, d] of qc.getQueriesData<InfiniteData<TaskPage>>({ queryKey: ["tasks", ws, "list"] })) {
    if (!d) continue;
    const f = key[3] as TaskFilters;
    const had = d.pages.some((p) => p.items.some((t) => t.id === before.id));
    const fits =
      (!f.teamId || f.teamId === after.teamId) &&
      (!f.status || f.status.includes(after.status)) &&
      (!f.assigneeId || f.assigneeId === after.assigneeId) &&
      (!f.initiativeId || f.initiativeId === (after.initiativeId ?? "none"));
    if (!had && !fits) continue;
    let pages = d.pages.map((p) => ({
      total: p.total - (had ? 1 : 0) + (fits ? 1 : 0),
      items: p.items.filter((t) => t.id !== before.id),
    }));
    if (fits) {
      // shortcut (TD-057): a card that sorts after every loaded one joins the last loaded page; the refetch on settle fixes the order.
      const i = pages.findIndex((p) => p.items.some((t) => byOrder(after, t) < 0));
      const at = i === -1 ? pages.length - 1 : i;
      pages = pages.map((p, n) => (n === at ? { ...p, items: [...p.items, after].sort(byOrder) } : p));
    }
    qc.setQueryData(key, { ...d, pages });
  }
}

/** Optimistic: the card moves at once; an error puts every cache back and says so. */
export function useUpdateTask(key?: string) {
  const ws = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { patch: TaskPatch; key?: string }) =>
      data<TaskView>(await apiRequest("PATCH", `${base(ws)}/tasks/${v.key ?? key}`, v.patch)),
    onMutate: async (v) => {
      const k = v.key ?? key ?? "";
      await qc.cancelQueries({ queryKey: tasksKey(ws) });
      const snapshot = qc.getQueriesData({ queryKey: tasksKey(ws) });
      const before = findTask(qc, ws, k);
      if (before) {
        const after = { ...before, ...v.patch } as TaskView;
        putInLists(qc, ws, before, after);
        if (qc.getQueryData(taskKey(ws, k))) qc.setQueryData(taskKey(ws, k), after);
      }
      return { snapshot };
    },
    onError: (_e, _v, ctx) => {
      for (const [k, d] of ctx?.snapshot ?? []) qc.setQueryData(k, d);
      // A locked workspace already gets the one trial ended toast from the query client.
      if (!isTrialEnded(_e)) toast.error(tasksCopy.board.failed);
    },
    onSettled: () => refresh(qc, ws),
  });
}

export function useDeleteTask() {
  const ws = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (key: string) => {
      await apiRequest("DELETE", `${base(ws)}/tasks/${key}`);
    },
    onSuccess: () => refresh(qc, ws),
  });
}

// shortcut (TD-058): one page of 200 comments, the API maximum; page them when a task outgrows it.
export function useTaskComments(key: string) {
  const ws = useWs();
  return useQuery<{ items: TaskComment[]; total: number }>({
    queryKey: [...taskKey(ws, key), "comments"],
    enabled: !!ws && !!key,
    staleTime: THIRTY_S,
    queryFn: async () => data(await apiRequest("GET", `${base(ws)}/tasks/${key}/comments?limit=200`)),
  });
}

export function useAddTaskComment(key: string) {
  const ws = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: string) => data<TaskComment>(await apiRequest("POST", `${base(ws)}/tasks/${key}/comments`, { body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...taskKey(ws, key), "comments"] }),
  });
}

export function useTaskPullRequests(key: string) {
  const ws = useWs();
  return useQuery<{ items: TaskPullRequest[]; total: number }>({
    queryKey: [...taskKey(ws, key), "pull-requests"],
    enabled: !!ws && !!key,
    staleTime: THIRTY_S,
    queryFn: async () => data(await apiRequest("GET", `${base(ws)}/tasks/${key}/pull-requests`)),
  });
}

export function useCurrentCycle(teamId: string | undefined) {
  const ws = useWs();
  return useQuery<CycleView | null>({
    queryKey: ["tasks", ws, "cycles", teamId, "current"],
    enabled: !!ws && !!teamId,
    staleTime: THIRTY_S,
    queryFn: async () => data<CycleView | null>(await apiRequest("GET", `${base(ws)}/cycles/current?teamId=${teamId}`)),
  });
}

/** The newest 50 cycles, newest first. */
export function useCycles(teamId: string | undefined, enabled = true) {
  const ws = useWs();
  return useQuery<{ items: CycleView[]; total: number }>({
    queryKey: ["tasks", ws, "cycles", teamId],
    enabled: !!ws && !!teamId && enabled,
    staleTime: THIRTY_S,
    queryFn: async () => data(await apiRequest("GET", `${base(ws)}/cycles?teamId=${teamId}&limit=50`)),
  });
}

export function useDeleteTaskComment(key: string) {
  const ws = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (commentId: string) => {
      await apiRequest("DELETE", `${base(ws)}/tasks/${key}/comments/${commentId}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...taskKey(ws, key), "comments"] }),
  });
}
