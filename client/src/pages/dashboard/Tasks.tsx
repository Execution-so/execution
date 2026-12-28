/**
 * /tasks: the built-in tracker's board and list for one team (spec "Screens").
 * Filters live in the query string so links keep them (DD5); the Board or List
 * choice lives in localStorage. Each visible column is its own paged query (D4).
 */
import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { format, subDays } from "date-fns";
import { useAuth } from "@/context/AuthContext";
import { assigneeOptions, memberLabel, useInitiatives, useMyTeams, useTeams, useWorkspaceMembers } from "@/hooks/use-api";
import { useWorkspaceIntegrations } from "@/hooks/use-integrations";
import { useCurrentCycle, useCycles, useTaskCount, useTasks, type TaskFilters } from "@/hooks/use-tasks";
import { EmptyState } from "@/components/ui/empty-state";
import { CycleHeader } from "@/components/tasks/CycleHeader";
import { Field } from "@/components/tasks/Field";
import { NewTaskDialog } from "@/components/tasks/NewTaskDialog";
import { SideCounts, TaskBoard } from "@/components/tasks/TaskBoard";
import { TaskList } from "@/components/tasks/TaskList";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { cn } from "@/lib/utils";
import type { TaskStatus } from "@shared/tasks";

/** The board's columns; they carry the cycle filter. Backlog and Cancelled never do (R-B). */
const IN_CYCLE: TaskStatus[] = ["todo", "in_progress", "done"];
const VIEW_KEY = "tasks.view";
type View = "board" | "list";

function initialView(): View {
  const saved = localStorage.getItem(VIEW_KEY);
  if (saved === "board" || saved === "list") return saved;
  // A phone opens List first (DD5).
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse) and (max-width: 767px)").matches
    ? "list"
    : "board";
}

export default function Tasks() {
  const { currentWorkspace } = useAuth();
  const ws = currentWorkspace?.id ?? null;
  const role = currentWorkspace?.role ?? "";
  const canEdit = !!role && role !== "viewer";
  const isAdmin = role === "owner" || role === "admin";

  const search = useSearch();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(search);
  const setParams = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams(search);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    const s = p.toString();
    setLocation(s ? `/tasks?${s}` : "/tasks");
  };

  const teamsQ = useTeams(ws);
  const mineQ = useMyTeams(ws);
  const teams = teamsQ.data?.teams ?? [];
  const mine = mineQ.data?.teams ?? [];
  // The user's primary team, once /me/teams has answered.
  const primary = mineQ.isFetched
    ? (mine.find((t) => t.isPrimaryTeam) ?? mine[0])?.id ?? (teams.find((t) => t.isDefault) ?? teams[0])?.id
    : undefined;
  const team = teams.find((t) => t.id === (params.get("team") ?? primary));
  const teamId = team?.id;
  const cyclesOn = !!team?.cycleWeeks;
  const teamKey = team?.taskKey ?? team?.name ?? "";
  const canSetUp = isAdmin || mine.find((t) => t.id === teamId)?.role === "lead";
  // Same rule as the server: an editor adds and changes tasks only in their own teams.
  const canWrite = canEdit && (isAdmin || mine.some((t) => t.id === teamId));

  const assignee = params.get("assignee") ?? undefined;
  const initiative = params.get("initiative") ?? undefined;
  const cycleParam = params.get("cycle") ?? undefined;
  const cycle = cyclesOn ? (cycleParam ?? "current") : undefined;
  const hasFilters = !!(assignee || initiative || (cyclesOn && cycleParam));
  const since = format(subDays(new Date(), 14), "yyyy-MM-dd");
  const filtersFor = (s: TaskStatus): TaskFilters => ({
    teamId,
    status: [s],
    assigneeId: assignee,
    initiativeId: initiative,
    ...(IN_CYCLE.includes(s) && { cycle, completedSince: s === "done" && !cyclesOn ? since : undefined }),
  });

  // Same keys as the columns, so these share their requests.
  const visible = [useTasks(filtersFor("todo")), useTasks(filtersFor("in_progress")), useTasks(filtersFor("done"))];
  const backlogN = useTaskCount(filtersFor("backlog"));
  const cancelledN = useTaskCount(filtersFor("cancelled"));
  const teamN = useTaskCount({ teamId });
  const visibleTotal = visible.every((q) => q.data) ? visible.reduce((n, q) => n + q.data!.pages[0].total, 0) : null;
  const nothing = visibleTotal === 0 && backlogN.data === 0 && cancelledN.data === 0;

  const currentQ = useCurrentCycle(cyclesOn ? teamId : undefined);
  const cyclesQ = useCycles(teamId, cyclesOn);
  const membersQ = useWorkspaceMembers(ws);
  const initiativesQ = useInitiatives(ws); // every team: a task can link to another team's initiative, as on the task page
  const integrationsQ = useWorkspaceIntegrations(ws);
  // Everyone, removed agents too, for names and the filter; new work goes only to who can take it.
  const members = (membersQ.data?.members ?? []).map((m) => ({ id: m.userId, label: memberLabel(m) }));
  const assignees = assigneeOptions(membersQ.data?.members ?? []);
  const initiatives = (initiativesQ.data?.initiatives ?? []).map((i) => ({ id: i.id, label: i.title }));
  const cycles = (cyclesQ.data?.items ?? []).map((c) => ({ id: c.id, label: copy.filters.cycleN(c.number) }));
  const memberName = (id: string | null) => (id ? members.find((m) => m.id === id)?.label : undefined);
  const otherTools = (integrationsQ.data?.data ?? []).some(
    (i) => (i.integrationType === "linear" || i.integrationType === "jira") && i.status === "active",
  );

  const [view, setView] = useState<View>(initialView);
  const choose = (v: View) => {
    localStorage.setItem(VIEW_KEY, v);
    setView(v);
  };
  const [opened, setOpened] = useState<TaskStatus[]>([]);
  const toggle = (s: TaskStatus) => setOpened((o) => (o.includes(s) ? o.filter((x) => x !== s) : [...o, s]));
  const statuses = [...IN_CYCLE, ...opened];

  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (!canWrite) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "c" || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el?.isContentEditable || el?.closest?.("input, textarea, select, [role='dialog'], [role='menu']")) return;
      e.preventDefault();
      setCreating(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canWrite]);

  const unlinkedHref = (() => {
    const p = new URLSearchParams(search);
    p.set("initiative", "none");
    return `/tasks?${p}`;
  })();
  const side = <SideCounts filtersFor={filtersFor} open={opened} onToggle={toggle} />;

  return (
    <div>
      <header className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-4">
          <h1>{copy.title}</h1>
          <Field label={copy.team}>
            {(id) => (
              <select id={id} className="input" value={teamId ?? ""} onChange={(e) => setParams({ team: e.target.value, cycle: undefined, initiative: undefined })}>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="flex items-center gap-2">
          <div className="seg" role="group" aria-label={copy.view}>
            {(["board", "list"] as const).map((v) => (
              <button key={v} type="button" className={cn(view === v && "sel")} aria-pressed={view === v} onClick={() => choose(v)}>
                {copy.views[v]}
              </button>
            ))}
          </div>
          {canWrite && teamId && (
            <button type="button" className="btn btn-ink btn-sm" onClick={() => setCreating(true)}>
              {copy.newTask}
            </button>
          )}
        </div>
      </header>

      {teamId && (
        <CycleHeader
          cycle={currentQ.data}
          cyclesOn={cyclesOn}
          canSetUp={canSetUp}
          teamKey={teamKey}
          teamId={teamId}
          unlinkedHref={unlinkedHref}
        />
      )}

      <div className="my-4 flex flex-wrap gap-3">
        <Field label={copy.filters.assignee}>
          {(id) => (
            <select id={id} className="input" value={assignee ?? ""} onChange={(e) => setParams({ assignee: e.target.value })}>
              <option value="">{copy.filters.anyone}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          )}
        </Field>
        {cyclesOn && (
          <Field label={copy.filters.cycle}>
            {(id) => (
              <select id={id} className="input" value={cycle === "current" ? "" : cycle} onChange={(e) => setParams({ cycle: e.target.value })}>
                <option value="">{copy.filters.current}</option>
                {cycles.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                <option value="none">{copy.filters.noCycle}</option>
              </select>
            )}
          </Field>
        )}
        <Field label={copy.filters.initiative}>
          {(id) => (
            <select id={id} className="input" value={initiative ?? ""} onChange={(e) => setParams({ initiative: e.target.value })}>
              <option value="">{copy.filters.anyInitiative}</option>
              <option value="none">{copy.filters.noInitiative}</option>
              {initiatives.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
          )}
        </Field>
      </div>

      {teamN.data === 0 ? (
        <EmptyState
          title={copy.empty.title}
          description={otherTools ? copy.empty.otherTools : undefined}
          primaryCTA={canWrite ? { label: copy.newTask, onClick: () => setCreating(true), primary: true } : undefined}
        />
      ) : hasFilters && nothing ? (
        <div className="card flex flex-col items-start gap-3 p-6">
          <p>{copy.filters.noMatch}</p>
          <button type="button" className="btn btn-line btn-sm" onClick={() => setLocation("/tasks")}>
            {copy.filters.clear}
          </button>
        </div>
      ) : (
        <>
          {cycle === "current" && visibleTotal === 0 && currentQ.data && (
            <p className="caption mb-3">{copy.cycle.emptyCurrent(currentQ.data.number)}</p>
          )}
          {view === "board" ? (
            <TaskBoard statuses={statuses} side={side} filtersFor={filtersFor} canEdit={canWrite} memberName={memberName} />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">{side}</div>
              <TaskList statuses={statuses} filtersFor={filtersFor} memberName={memberName} />
            </div>
          )}
        </>
      )}

      {creating && teamId && (
        <NewTaskDialog
          teamId={teamId}
          cyclesOn={cyclesOn}
          members={assignees}
          initiatives={initiatives}
          cycles={cycles}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}
