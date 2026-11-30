import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/tasks/Field";
import { Switch } from "@/components/ui/switch";
import { useCreateTask } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from "@shared/tasks";

type Option = { id: string; label: string };

const EMPTY = { title: "", description: "", status: "todo" as TaskStatus, priority: "none" as TaskPriority, assigneeId: "", initiativeId: "", cycleId: "", dueDate: "" };
const CHIP = "btn btn-line btn-sm";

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
  const [failed, setFailed] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const moreId = useId();
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.title.trim() || create.isPending) return;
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
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{copy.dialog.title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label={copy.dialog.taskTitle}>
            {(id) => <input id={id} ref={title} className="input" required maxLength={255} autoFocus value={f.title} onChange={set("title")} />}
          </Field>
          <Field label={copy.dialog.description}>
            {(id) => <textarea id={id} className="input min-h-24" maxLength={20000} value={f.description} onChange={set("description")} />}
          </Field>
          <div className="flex flex-wrap gap-3">
            <Field label={copy.dialog.status}>
              {(id) => (
                <select id={id} className={CHIP} value={f.status} onChange={set("status")}>
                  {TASK_STATUSES.map((s) => <option key={s} value={s}>{copy.status[s]}</option>)}
                </select>
              )}
            </Field>
            <Field label={copy.dialog.priority}>
              {(id) => (
                <select id={id} className={CHIP} value={f.priority} onChange={set("priority")}>
                  {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{copy.priority[p]}</option>)}
                </select>
              )}
            </Field>
            <Field label={copy.dialog.assignee}>
              {(id) => (
                <select id={id} className={CHIP} value={f.assigneeId} onChange={set("assigneeId")}>
                  <option value="">{copy.dialog.nobody}</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              )}
            </Field>
            <Field label={copy.dialog.initiative}>
              {(id) => (
                <select id={id} className={CHIP} value={f.initiativeId} onChange={set("initiativeId")}>
                  <option value="">{copy.dialog.noInitiative}</option>
                  {initiatives.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                </select>
              )}
            </Field>
            {cyclesOn && (
              <Field label={copy.dialog.cycle}>
                {(id) => (
                  <select id={id} className={CHIP} value={f.cycleId} onChange={set("cycleId")}>
                    <option value="">{copy.dialog.cycleAuto}</option>
                    <option value="none">{copy.filters.noCycle}</option>
                    {cycles.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                )}
              </Field>
            )}
            <Field label={copy.dialog.due}>
              {(id) => <input id={id} type="date" className={CHIP} value={f.dueDate} onChange={set("dueDate")} />}
            </Field>
          </div>
          {failed && <p className="alert-drift">{copy.dialog.failed}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch id={moreId} checked={more} onCheckedChange={setMore} />
              <label htmlFor={moreId} className="label">
                {copy.dialog.createMore}
              </label>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn btn-line" onClick={onClose}>
                {copy.dialog.cancel}
              </button>
              <button type="submit" className="btn btn-ink" aria-busy={create.isPending} disabled={create.isPending}>
                {copy.dialog.create}
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
