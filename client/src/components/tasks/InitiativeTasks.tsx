import { useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { useMyTeams, useTeams, useWorkspaceMembers } from "@/hooks/use-api";
import { useCycles, useTasks } from "@/hooks/use-tasks";
import { NewTaskDialog } from "@/components/tasks/NewTaskDialog";
import { STATUS_STAMP } from "@/components/tasks/TaskCard";
import { tasksCopy as copy } from "@/lib/copy/tasks";

const ROWS = 5;

/** The initiative page's Tasks section: 5 rows, then a link to the filtered Tasks page (DD1). */
export function InitiativeTasks({ initiativeId, teamId, title }: { initiativeId: string; teamId: string; title: string }) {
  const { currentWorkspace } = useAuth();
  const ws = currentWorkspace?.id ?? null;
  const role = currentWorkspace?.role ?? "";
  const mine = useMyTeams(ws).data?.teams ?? [];
  // Same rule as the server: an editor adds tasks only to their own teams.
  const canEdit = !!role && role !== "viewer" && (role === "owner" || role === "admin" || mine.some((t) => t.id === teamId));
  // No team filter: a task of another team can link this initiative.
  const q = useTasks({ initiativeId });
  const team = (useTeams(ws).data?.teams ?? []).find((t) => t.id === teamId);
  const cyclesOn = !!team?.cycleWeeks;
  const members = (useWorkspaceMembers(ws).data?.members ?? []).map((m) => ({ id: m.userId, label: m.fullName ?? m.email }));
  const cycles = (useCycles(teamId, cyclesOn).data?.items ?? []).map((c) => ({ id: c.id, label: copy.filters.cycleN(c.number) }));
  const [creating, setCreating] = useState(false);
  const total = q.data?.pages[0].total ?? 0;
  // The Tasks page opens on one team: the first loaded task's, else the initiative's own.
  const linkTeam = q.data?.pages[0].items[0]?.teamId ?? teamId;
  const rows = (q.data?.pages[0].items ?? []).slice(0, ROWS);

  return (
    <section id="initiative-tasks" aria-labelledby="initiative-tasks-h" className="card flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="initiative-tasks-h" className="label">
          {copy.initiative.title}
        </h2>
        {canEdit && team?.taskKey && (
          <button type="button" className="btn btn-line btn-sm" onClick={() => setCreating(true)}>
            {copy.newTask}
          </button>
        )}
      </div>
      {q.data && total === 0 && <p className="caption">{copy.initiative.empty}</p>}
      <ul className="flex flex-col gap-1">
        {rows.map((t) => (
          <li key={t.id} className="flex items-baseline gap-2">
            <span className="mono caption">{t.key}</span>
            <Link href={`/tasks/${t.key}`} className="min-w-0 flex-1 truncate underline">
              {t.title}
            </Link>
            <span className={`stamp ${STATUS_STAMP[t.status]}`}>{copy.status[t.status]}</span>
          </li>
        ))}
      </ul>
      {total > ROWS && (
        <Link href={`/tasks?initiative=${initiativeId}${linkTeam ? `&team=${linkTeam}` : ""}`} className="underline">
          {copy.initiative.viewAll(total)}
        </Link>
      )}
      {creating && (
        <NewTaskDialog
          teamId={teamId}
          cyclesOn={cyclesOn}
          members={members}
          initiatives={[{ id: initiativeId, label: title }]}
          cycles={cycles}
          defaults={{ initiativeId }}
          onClose={() => setCreating(false)}
        />
      )}
    </section>
  );
}
