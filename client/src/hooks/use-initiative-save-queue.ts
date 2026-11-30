import { useMemo, useReducer, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getAuthHeaders } from "@/lib/queryClient";
import type { Initiative } from "@/hooks/use-api";

export type InitiativeSaveState = "idle" | "saving" | "saved" | "error";

export type InitiativeSaveQueue = {
  /** Resolves with the saved initiative; rejects with an Error carrying `status`. */
  enqueue(initiativeId: string, body: Record<string, unknown>): Promise<Initiative>;
  stateOf(initiativeId: string): InitiativeSaveState;
  /** Resends the last failed body (newer queued values for the same keys win). */
  retry(initiativeId: string): void;
  /** The server's reason when it refused the last save (a 4xx); Try again would fail the same way. */
  refusedOf(initiativeId: string): string | null;
  /** A failed body is waiting for Try again (shown even when a refusal is also recorded). */
  hasFailed(initiativeId: string): boolean;
  /** Resolves once nothing is in flight or queued for this id. */
  idle(initiativeId: string): Promise<void>;
};

const REFUSALS = new Set([400, 403, 404, 409, 422]);
/** Statuses where sending it again fails the same way (F4). 401, 429 and the rest are worth a Try again. */
export const isRefusalStatus = (err: unknown) => REFUSALS.has((err as { status?: number } | null)?.status ?? 0);
/** A final refusal: no Try again. A refusal of a body with more than one key is marked `retryable` by the queue. */
export const isRefused = (err: unknown) => isRefusalStatus(err) && !(err as { retryable?: boolean }).retryable;

type Waiter = { resolve: (i: Initiative) => void; reject: (e: unknown) => void };
/** `own`: a body carrying `expected` (an Undo, E7). It never merges, and its caller handles a failure (T3-d, T8-a). */
type Job = { body: Record<string, unknown>; waiters: Waiter[]; own: boolean };
type Entry = {
  state: InitiativeSaveState;
  inFlight: Job | null;
  jobs: Job[];
  failed: Record<string, unknown> | null;
  refused: string | null;
  idle: (() => void)[];
};

/**
 * One save queue per initiative (R8, eng re-run E1): a single PATCH in flight
 * per id, the next starts once it settles, and bodies queued meanwhile merge by
 * key (later wins). A body with `expected` queues as its own job. The queue
 * lives in a ref so a job keeps running after the component that queued it
 * unmounts; the page that owns the hook stays mounted.
 */
export function useInitiativeSaveQueue(workspaceId: string): InitiativeSaveQueue {
  const queryClient = useQueryClient();
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const env = useRef({ workspaceId, queryClient, bump });
  env.current = { workspaceId, queryClient, bump };
  const entries = useRef(new Map<string, Entry>()).current;

  const api = useRef<InitiativeSaveQueue | null>(null);
  if (!api.current) {
    const entry = (id: string): Entry => {
      let e = entries.get(id);
      if (!e) entries.set(id, (e = { state: "idle", inFlight: null, jobs: [], failed: null, refused: null, idle: [] }));
      return e;
    };

    const send = async (id: string, body: Record<string, unknown>): Promise<Initiative> => {
      const { workspaceId: ws, queryClient: qc } = env.current;
      const res = await fetch(`/api/workspaces/${ws}/initiatives/${id}`, {
        method: "PATCH",
        headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(body),
        credentials: "include",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw Object.assign(new Error(err.error || `Failed to update initiative (${res.status})`), { status: res.status });
      }
      const initiative = ((await res.json()) as { data: { initiative: Initiative } }).data.initiative;
      // The same keys useUpdateInitiative invalidates; the detail cache takes the response at once so no field flickers back.
      const detail = [`/api/workspaces/${ws}/initiatives/${id}`];
      qc.setQueryData<{ initiative: Initiative }>(detail, (old) => (old ? { ...old, initiative: { ...old.initiative, ...initiative } } : old));
      qc.invalidateQueries({ queryKey: [`/api/workspaces/${ws}/initiatives`] });
      qc.invalidateQueries({ queryKey: detail });
      qc.invalidateQueries({ queryKey: [`/api/workspaces/${ws}/initiatives/roadmap-data`] });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`/api/workspaces/${ws}/plans/`) });
      return initiative;
    };

    const pump = async (id: string) => {
      const e = entry(id);
      if (e.inFlight || !e.jobs.length) return;
      const job = e.jobs.shift()!;
      const { body, waiters, own } = job;
      const before = e.state;
      e.inFlight = job;
      e.state = "saving";
      env.current.bump();
      try {
        const initiative = await send(id, body);
        // A key this save carried is settled: Try again must not send its older failed value (F3).
        if (e.failed) {
          const left = Object.fromEntries(Object.entries(e.failed).filter(([k]) => !(k in body)));
          e.failed = Object.keys(left).length ? left : null;
        }
        // Any success clears a refusal and shows Saved, an Undo's too: on purpose, the server took the last write (8b item 5).
        e.refused = null;
        e.state = e.failed ? "error" : "saved";
        waiters.forEach((w) => w.resolve(initiative));
      } catch (err) {
        if (own) {
          // An Undo that failed leaves the save line as it was; its caller says what happened (T8-a, M5).
          e.state = e.failed || e.refused ? "error" : before;
        } else {
          // A refused one-key body would fail the same way again: keep its reason, never resend it (F4).
          // The client cannot tell which key of a merged body was refused, so all of them wait for Try again.
          // The date pair alone stays final: the panel checks it first, so a retry fails the same way (ruling F2-b).
          const keys = Object.keys(body);
          const datePair = keys.every((k) => k === "startDate" || k === "endDate");
          const refusal = isRefusalStatus(err);
          // Every waiter of this job holds this same Error, so all of them see one verdict, on purpose (M7).
          if (refusal && keys.length > 1 && !datePair) Object.assign(err as object, { retryable: true });
          e.refused = refusal ? (err as Error).message : null;
          if (!isRefused(err)) e.failed = { ...e.failed, ...body };
          e.state = "error";
        }
        waiters.forEach((w) => w.reject(err));
      } finally {
        e.inFlight = null;
        if (e.jobs.length) void pump(id);
        else e.idle.splice(0).forEach((r) => r());
        env.current.bump();
      }
    };

    const enqueue = (id: string, body: Record<string, unknown>) =>
      new Promise<Initiative>((resolve, reject) => {
        const e = entry(id);
        const own = "expected" in body;
        const last = e.jobs.at(-1);
        const waiter = { resolve, reject };
        if (!own && last && !last.own) {
          last.body = { ...last.body, ...body };
          last.waiters.push(waiter);
        } else e.jobs.push({ body, waiters: [waiter], own });
        void pump(id);
      });

    api.current = {
      enqueue,
      stateOf: (id) => entries.get(id)?.state ?? "idle",
      refusedOf: (id) => entries.get(id)?.refused ?? null,
      hasFailed: (id) => !!entries.get(id)?.failed,
      retry: (id) => {
        const e = entries.get(id);
        if (!e?.failed) return;
        // Anything in flight or queued since, an Undo included, is newer than the failed values: drop its keys (8b item 4).
        const newer = new Set([e.inFlight, ...e.jobs].flatMap((j) => (j ? Object.keys(j.body) : [])));
        const left = Object.fromEntries(Object.entries(e.failed).filter(([k]) => !newer.has(k)));
        e.failed = null;
        env.current.bump();
        if (!Object.keys(left).length) return;
        const last = e.jobs.at(-1);
        if (last && !last.own) last.body = { ...left, ...last.body };
        else enqueue(id, left).catch(() => {});
      },
      idle: (id) => {
        const e = entries.get(id);
        if (!e || (!e.inFlight && !e.jobs.length)) return Promise.resolve();
        return new Promise<void>((r) => e.idle.push(r));
      },
    };
  }
  // A new object on every state change so consumers re-render and read stateOf afresh.
  return useMemo(() => ({ ...api.current! }), [version]);
}
