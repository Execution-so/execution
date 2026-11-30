import { Field } from "@/components/tasks/Field";
import type { TaskPatch } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskView } from "@shared/tasks";

type Option = { id: string; label: string };

/** Each control saves on change. A viewer sees them disabled. */
export function TaskProperties({
  task: t,
  canEdit,
  cyclesOn,
  members,
  initiatives,
  cycles,
  onPatch,
}: {
  task: TaskView;
  canEdit: boolean;
  cyclesOn: boolean;
  members: Option[];
  initiatives: Option[];
  cycles: Option[];
  onPatch: (patch: TaskPatch) => void;
}) {
  const off = !canEdit;
  return (
    <aside aria-label={copy.page.properties} className="card flex flex-col gap-3 p-4">
      <Field label={copy.dialog.status}>
        {(id) => (
          <select id={id} className="input" disabled={off} value={t.status} onChange={(e) => onPatch({ status: e.target.value as TaskView["status"] })}>
            {TASK_STATUSES.map((s) => <option key={s} value={s}>{copy.status[s]}</option>)}
          </select>
        )}
      </Field>
      <Field label={copy.dialog.priority}>
        {(id) => (
          <select id={id} className="input" disabled={off} value={t.priority} onChange={(e) => onPatch({ priority: e.target.value as TaskView["priority"] })}>
            {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{copy.priority[p]}</option>)}
          </select>
        )}
      </Field>
      <Field label={copy.dialog.assignee}>
        {(id) => (
          <select id={id} className="input" disabled={off} value={t.assigneeId ?? ""} onChange={(e) => onPatch({ assigneeId: e.target.value || null })}>
            <option value="">{copy.dialog.nobody}</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        )}
      </Field>
      <Field label={copy.dialog.initiative}>
        {(id) => (
          <select id={id} className="input" disabled={off} value={t.initiativeId ?? ""} onChange={(e) => onPatch({ initiativeId: e.target.value || null })}>
            <option value="">{copy.dialog.noInitiative}</option>
            {initiatives.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        )}
      </Field>
      {cyclesOn && (
        <Field label={copy.dialog.cycle}>
          {(id) => (
            <select id={id} className="input" disabled={off} value={t.cycleId ?? ""} onChange={(e) => onPatch({ cycleId: e.target.value || null })}>
              <option value="">{copy.filters.noCycle}</option>
              {cycles.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field label={copy.dialog.due}>
        {(id) => <input id={id} type="date" className="input" disabled={off} value={t.dueDate ?? ""} onChange={(e) => onPatch({ dueDate: e.target.value || null })} />}
      </Field>
    </aside>
  );
}
