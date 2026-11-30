import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Field } from "@/components/tasks/Field";
import { apiRequest } from "@/lib/queryClient";
import { tasksCopy } from "@/lib/copy/tasks";
import { TASK_KEY_RE } from "@shared/tasks";
import { useMyTeams, type Team } from "@/hooks/use-api";

const copy = tasksCopy.teamSettings;
const LENGTHS = [1, 2, 4];

/** Task key and cycle settings for one team. Only a team lead or an admin gets inputs; others read the values. */
export function TeamTaskSettings({ workspaceId, team, isAdmin }: { workspaceId: string; team: Team; isAdmin: boolean }) {
  const qc = useQueryClient();
  const mine = useMyTeams(workspaceId).data?.teams ?? [];
  const canEdit = isAdmin || mine.find((t) => t.id === team.id)?.role === "lead";

  const saved = { key: team.taskKey ?? "", weeks: team.cycleWeeks ?? null, day: team.cycleStartDay ?? 1 };
  const [key, setKey] = useState(saved.key);
  const [on, setOn] = useState(saved.weeks !== null);
  const [weeks, setWeeks] = useState(saved.weeks ?? 2);
  const [day, setDay] = useState(saved.day);
  const [taken, setTaken] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!canEdit) {
    return (
      <div>
        <h3>{copy.title}</h3>
        <p>{copy.keyLabel}: {saved.key || copy.keyNone}</p>
        <p>{copy.cycles}: {saved.weeks ? `${copy.weeks(saved.weeks)}, ${copy.days[saved.day]}` : copy.cyclesOff}</p>
        <p className="caption">{copy.leadOnly}</p>
      </div>
    );
  }

  const keyChanged = key !== saved.key;
  const keyBad = key !== "" && !TASK_KEY_RE.test(key);
  const cyclesChanged = on !== (saved.weeks !== null) || (on && (weeks !== saved.weeks || day !== saved.day));
  const dirty = (keyChanged && key !== "") || cyclesChanged;

  const save = async () => {
    const body: Record<string, unknown> = {};
    if (keyChanged && key !== "") body.taskKey = key;
    if (cyclesChanged) {
      body.cycleWeeks = on ? weeks : null;
      if (on) body.cycleStartDay = day;
    }
    setBusy(true);
    setTaken(false);
    try {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/teams/${team.id}`, body);
      toast.success(copy.saved);
      await qc.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams`] });
    } catch (err) {
      // apiRequest throws on a non-2xx with the status first in the message.
      if (err instanceof Error && err.message.startsWith("409")) setTaken(true);
      else toast.error(copy.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <h3>{copy.title}</h3>
      <Field label={copy.keyLabel}>
        {(id) => (
          <input
            id={id}
            className="input"
            value={key}
            maxLength={5}
            aria-invalid={keyBad}
            onChange={(e) => {
              setKey(e.target.value.toUpperCase());
              setTaken(false);
            }}
          />
        )}
      </Field>
      <p className="caption">{copy.keyHelp}</p>
      {keyBad && <p className="alert-drift">{copy.keyInvalid}</p>}
      {taken && <p className="alert-drift">{copy.keyTaken(key)}</p>}
      {keyChanged && !keyBad && saved.key && key && <p className="alert-drift">{copy.keyChange(saved.key, key)}</p>}
      <label className="label" style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" role="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
        {copy.cyclesOn}
      </label>
      {on && (
        <>
          <Field label={copy.length}>
            {(id) => (
              <select id={id} className="input" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
                {LENGTHS.map((n) => (
                  <option key={n} value={n}>{copy.weeks(n)}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={copy.startDay}>
            {(id) => (
              <select id={id} className="input" value={day} onChange={(e) => setDay(Number(e.target.value))}>
                {copy.days.map((d, i) => (
                  <option key={d} value={i}>{d}</option>
                ))}
              </select>
            )}
          </Field>
        </>
      )}
      <button type="button" className="btn" disabled={!dirty || keyBad || busy} onClick={save}>
        {copy.save}
      </button>
    </div>
  );
}
