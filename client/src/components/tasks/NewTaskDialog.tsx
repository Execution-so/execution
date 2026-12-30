import { useWorkspaceLocked } from "@/edition";
import { isTrialEnded } from "@/lib/queryClient";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/tasks/Field";
import { TaskSelect } from "@/components/tasks/TaskSelect";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { useCreateTask } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from "@shared/tasks";

type Option = { id: string; label: string };

const EMPTY = { title: "", description: "", status: "todo" as TaskStatus, priority: "none" as TaskPriority, assigneeId: "", initiativeId: "", cycleId: "", dueDate: "" };

/** Mounted only while open, so each opening starts clean. Team comes from the page. */
export function NewTaskDialog({
  teamId,
  cyclesOn,
  members,
  initiatives,
  cycles,
  defaults,
  onClose,
}: {
  teamId: string;
  cyclesOn: boolean;
  members: Option[];
  initiatives: Option[];
  cycles: Option[];
  /** Pre-filled when opened from an initiative. */
  defaults?: Partial<{ initiativeId: string; teamId: string }>;
  onClose: () => void;
}) {
  const create = useCreateTask();
  const [f, setF] = useState({ ...EMPTY, initiativeId: defaults?.initiativeId ?? "" });
  const [more, setMore] = useState(false);
  const locked = useWorkspaceLocked() || isTrialEnded(create.error);
  const [failed, setFailed] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const moreId = useId();
  const set = (k: keyof typeof EMPTY, value: string) => setF((x) => ({ ...x, [k]: value }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (locked || !f.title.trim() || create.isPending) return;
    setFailed(false);
    create
      .mutateAsync({
        teamId: defaults?.teamId ?? teamId,
        title: f.title.trim(),
        description: f.description || undefined,
        status: f.status,
        priority: f.priority,
        assigneeId: f.assigneeId || undefined,
        initiativeId: f.initiativeId || undefined,
        // "" lets the server place it (the current cycle for a status in one); "none" keeps it out.
        cycleId: f.cycleId === "" ? undefined : f.cycleId === "none" ? null : f.cycleId,
        dueDate: f.dueDate || undefined,
      })
      .then((t) => {
        toast.success(copy.dialog.created(t.key));
        if (!more) return onClose();
        setF((x) => ({ ...x, title: "", description: "" }));
        title.current?.focus();
      })
      .catch(() => setFailed(true));
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] grid-cols-1 overflow-y-auto rounded-lg p-3 min-[360px]:p-4 sm:p-6"
      >
        <DialogHeader className="text-left">
          <DialogTitle>{copy.dialog.title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label={copy.dialog.taskTitle}>
            {(id) => <Input id={id} ref={title} className="pointer-coarse:min-h-11" required maxLength={255} autoFocus value={f.title} onChange={(e) => set("title", e.target.value)} />}
          </Field>
          <Field label={copy.dialog.description}>
            {(id) => <Textarea id={id} className="min-h-16 resize-y min-[360px]:min-h-24" maxLength={20000} value={f.description} onChange={(e) => set("description", e.target.value)} />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <TaskSelect
              label={copy.dialog.status}
              value={f.status}
              options={TASK_STATUSES.map((id) => ({ id, label: copy.status[id] }))}
              onChange={(value) => set("status", value)}
            />
            <TaskSelect
              label={copy.dialog.priority}
              value={f.priority}
              options={TASK_PRIORITIES.map((id) => ({ id, label: copy.priority[id] }))}
              onChange={(value) => set("priority", value)}
            />
            <TaskSelect
              label={copy.dialog.assignee}
              value={f.assigneeId || "none"}
              options={[{ id: "none", label: copy.dialog.nobody }, ...members]}
              onChange={(id) => set("assigneeId", id === "none" ? "" : id)}
            />
            <TaskSelect
              label={copy.dialog.initiative}
              value={f.initiativeId || "none"}
              options={[{ id: "none", label: copy.dialog.noInitiative }, ...initiatives]}
              onChange={(id) => set("initiativeId", id === "none" ? "" : id)}
            />
            {cyclesOn && (
              <TaskSelect
                label={copy.dialog.cycle}
                value={f.cycleId || "auto"}
                options={[
                  { id: "auto", label: copy.dialog.cycleAuto },
                  { id: "none", label: copy.filters.noCycle },
                  ...cycles,
                ]}
                onChange={(id) => set("cycleId", id === "auto" ? "" : id)}
              />
            )}
            <Field label={copy.dialog.due} className={cyclesOn ? "field min-w-0" : "field col-span-2"}>
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  className="block min-w-0 px-2 text-sm pointer-coarse:min-h-11 sm:px-3 [&::-webkit-calendar-picker-indicator]:ml-auto"
                  value={f.dueDate}
                  onChange={(e) => set("dueDate", e.target.value)}
                />
              )}
            </Field>
          </div>
          {locked ? <p role="alert" className="alert-drift">This workspace is read-only. An owner or admin can choose a plan in Billing to create tasks.</p> : failed && <p className="alert-drift">{copy.dialog.failed}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch id={moreId} checked={more} onCheckedChange={setMore} />
              <label htmlFor={moreId} className="label">
                {copy.dialog.createMore}
              </label>
            </div>
            <div className="ml-auto flex gap-2">
              <button type="button" className="btn btn-line" onClick={onClose}>
                {copy.dialog.cancel}
              </button>
              <button type="submit" className="btn btn-ink" aria-busy={create.isPending} disabled={locked || create.isPending}>
                {copy.dialog.create}
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
