/**
 * /tasks/:key: one task. Title and description edit in place (DD6: Enter or
 * blur saves, Escape reverts, an empty title is refused); properties sit on
 * the right, or under the title on a narrow screen (DOM order does that).
 */
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { assigneeOptions, memberLabel, useInitiatives, useMyTeams, useTeams, useWorkspaceMembers } from "@/hooks/use-api";
import { useCycles, useDeleteTask, useTask, useUpdateTask, type TaskPatch } from "@/hooks/use-tasks";
import { Field } from "@/components/tasks/Field";
import { TaskComments } from "@/components/tasks/TaskComments";
import { TaskProperties } from "@/components/tasks/TaskProperties";
import { TaskPullRequests } from "@/components/tasks/TaskPullRequests";
import { tasksCopy as copy } from "@/lib/copy/tasks";

export default function TaskDetail() {
  const [, params] = useRoute("/tasks/:key");
  const key = params?.key ?? "";
  const [, setLocation] = useLocation();
  const { currentWorkspace, user } = useAuth();
  const ws = currentWorkspace?.id ?? null;
  const role = currentWorkspace?.role ?? "";
  const canEdit = !!role && role !== "viewer";
  const isAdmin = role === "owner" || role === "admin";

  const taskQ = useTask(key);
  const task = taskQ.data;
  const update = useUpdateTask(key);
  const remove = useDeleteTask();
  const team = (useTeams(ws).data?.teams ?? []).find((t) => t.id === task?.teamId);
  const mine = useMyTeams(ws).data?.teams ?? [];
  // Same rule as the server: an editor changes tasks only in their own teams. Comments stay open to every editor.
  const canChange = canEdit && (isAdmin || mine.some((t) => t.id === task?.teamId));
  const cyclesOn = !!team?.cycleWeeks;
  const membersQ = useWorkspaceMembers(ws);
  const members = (membersQ.data?.members ?? []).map((m) => ({ id: m.userId, label: memberLabel(m) }));
  // A removed agent stays on the task it has, and is offered for nothing else.
  const assignees = assigneeOptions(membersQ.data?.members ?? [], [task?.assigneeId]);
  // Every initiative: a task may link one of another team.
  const initiatives = (useInitiatives(ws).data?.initiatives ?? []).map((i) => ({ id: i.id, label: i.title }));
  const cycles = (useCycles(task?.teamId, cyclesOn).data?.items ?? []).map((c) => ({ id: c.id, label: copy.filters.cycleN(c.number) }));
  const memberName = (id: string | null) => (id ? members.find((m) => m.id === id)?.label : undefined);

  // Drafts are form state; the task itself stays in React Query.
  const [title, setTitle] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function save(patch: TaskPatch, onFail?: () => void) {
    setError(null);
    try {
      await update.mutateAsync({ patch });
      setSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSaved(false), 2000);
      return true;
    } catch {
      onFail?.();
      return false;
    }
  }

  if (taskQ.isLoading || !ws) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <div className="skel h-8 w-2/3" />
        <div className="skel h-24" />
      </div>
    );
  }
  if (taskQ.isError || !task) {
    if (taskQ.error?.status === 404) {
      return (
        <div className="card flex flex-col items-start gap-2 p-6">
          <h1 className="h2">{copy.page.notFoundTitle}</h1>
          <p>{copy.page.notFoundBody}</p>
          <Link href="/tasks" className="underline">
            {copy.page.back}
          </Link>
        </div>
      );
    }
    return (
      <div className="alert-drift flex items-center gap-3">
        <p>{copy.page.loadFailed}</p>
        <button type="button" className="btn btn-line btn-sm" onClick={() => taskQ.refetch()}>
          {copy.board.retry}
        </button>
      </div>
    );
  }

  const commitTitle = () => {
    if (title === null) return;
    const next = title.trim();
    if (next === task.title) return setTitle(null);
    if (!next) {
      setError(copy.page.titleRequired);
      return setTitle(null);
    }
    void save({ title: next }, () => setError(copy.page.titleFailed)).finally(() => setTitle(null));
  };
  const commitDescription = () => {
    if (description === null) return;
    const next = description;
    if (next === (task.description ?? "")) return setDescription(null);
    // Keep the typed text until the save lands, so a failure loses nothing.
    void save({ description: next || null }, () => setError(copy.page.descriptionFailed)).then((ok) => ok && setDescription(null));
  };
  const canDelete = canEdit && (task.creatorId === user?.id || isAdmin);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="flex flex-col gap-2 lg:col-start-1">
        <Link href="/tasks" className="caption underline">
          {copy.page.back}
        </Link>
        <span className="mono caption">{task.key}</span>
        <Field label={copy.page.titleLabel}>
          {(id) => (
            <input
              id={id}
              className="input"
              maxLength={255}
              disabled={!canChange}
              value={title ?? task.title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  setTitle(null);
                  setError(null);
                }
              }}
            />
          )}
        </Field>
        <p role="status" aria-live="polite" className="caption min-h-5">
          {saved ? copy.page.saved : ""}
        </p>
        {error && <p className="alert-drift">{error}</p>}
      </div>

      <div className="lg:col-start-2 lg:row-span-4 lg:row-start-1">
        <TaskProperties
          task={task}
          canEdit={canChange}
          cyclesOn={cyclesOn}
          members={assignees}
          initiatives={initiatives}
          cycles={cycles}
          onPatch={(patch) => void save(patch)}
        />
        {canDelete && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {confirming ? (
              <>
                <span>{copy.page.confirmDelete}</span>
                <button
                  type="button"
                  className="btn btn-line btn-sm"
                  onClick={() =>
                    remove.mutate(key, {
                      onSuccess: () => {
                        toast.success(copy.page.deleted(key));
                        setLocation("/tasks");
                      },
                      onError: () => toast.error(copy.page.deleteFailed),
                    })
                  }
                >
                  {copy.page.confirmYes}
                </button>
                <button type="button" className="btn btn-line btn-sm" onClick={() => setConfirming(false)}>
                  {copy.page.confirmNo}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-line btn-sm" onClick={() => setConfirming(true)}>
                {copy.page.delete}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-6 lg:col-start-1">
        <Field label={copy.page.descriptionLabel}>
          {(id) => (
            <textarea
              id={id}
              className="input min-h-32"
              maxLength={20000}
              disabled={!canChange}
              placeholder={copy.page.descriptionEmpty}
              value={description ?? task.description ?? ""}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={commitDescription}
            />
          )}
        </Field>
        <TaskPullRequests taskKey={key} />
        <TaskComments taskKey={key} userId={user?.id ?? ""} canEdit={canEdit} isAdmin={isAdmin} memberName={memberName} />
      </div>
    </div>
  );
}
