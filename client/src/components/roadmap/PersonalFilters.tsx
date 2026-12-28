import { useState } from "react";
import type { Initiative, RoadmapSwimLane, InitiativeDependency } from "@/hooks/use-api";
import type { PersonalFilters as Filters } from "@shared/roadmap-planning";
import { usePersonalViews } from "@/hooks/use-roadmap-planning";
import { toast } from "sonner";

export function filterWork(
  lanes: RoadmapSwimLane[],
  unlinked: Initiative[],
  edges: InitiativeDependency[],
  f: Filters,
  userId: string,
) {
  if (!Object.values(f).some(Boolean)) return { lanes, unlinked };
  const connected = new Set(edges.flatMap((e) => [e.fromInitiativeId, e.toInitiativeId]));
  const search = f.search?.trim().toLowerCase();
  const matches = (i: Initiative, l?: RoadmapSwimLane) => {
    const assigned = (id: string) => i.assignees?.some((a) => a.userId === id);
    return (
      (!f.mine || i.ownerId === userId || assigned(userId)) &&
      (!f.assignee || assigned(f.assignee)) &&
      (!f.owner || f.owner === i.ownerId) &&
      (!f.objective || f.objective === l?.objectiveId) &&
      (!f.keyResult || f.keyResult === l?.keyResult.id) &&
      (!f.blocked || i.status === "blocked") &&
      (!f.dependencies || connected.has(i.id)) &&
      (!f.from || (i.endDate && i.endDate >= f.from)) &&
      (!f.to || (i.startDate && i.startDate <= f.to)) &&
      (!search ||
        [i.title, l?.keyResult.title, l?.objectiveTitle, l?.planName].some((s) => s?.toLowerCase().includes(search)))
    );
  };
  const seen = new Set<string>();
  return {
    lanes: lanes
      .map((l) => ({
        ...l,
        initiatives: l.initiatives.filter((i) => {
          if (seen.has(i.id) || !matches(i, l)) return false;
          seen.add(i.id);
          return true;
        }),
      }))
      .filter((l) => l.initiatives.length),
    unlinked: unlinked.filter((i) => matches(i)),
  };
}

export function PersonalFilters({
  lanes,
  unlinked,
  roadmapId,
  value: f,
  set,
}: {
  lanes: RoadmapSwimLane[];
  unlinked: Initiative[];
  roadmapId: string;
  value: Filters;
  set: (f: Filters) => void;
}) {
  const { list, change } = usePersonalViews();
  const [open, toggle] = useState(false);
  const [name, setName] = useState("");
  const work = [...lanes.flatMap((l) => l.initiatives), ...unlinked];
  const members = new Map(work.map((i) => [i.ownerId, i.ownerName || "Unknown owner"]));
  const assignees = new Map(work.flatMap((i) => i.assignees?.map((a) => [a.userId, a.fullName] as const) ?? []));
  const selects = [
    ["owner", "Owner", members],
    ["assignee", "Assignee", assignees],
    ["objective", "Objective", new Map(lanes.map((l) => [l.objectiveId, l.objectiveTitle]))],
    ["keyResult", "Key Result", new Map(lanes.map((l) => [l.keyResult.id, l.keyResult.title]))],
  ] as const;
  const views = list.data?.filter((v) => v.roadmapId === roadmapId) ?? [];
  const active = Object.values(f).some(Boolean);
  const invalid = !!(f.to && f.from && f.to < f.from);
  const update = (k: keyof Filters, v: string | boolean) => set({ ...f, [k]: v || undefined });
  const summary = [
    ...selects.map(([key, label, options]) => (f[key] ? label + " · " + (options.get(f[key]!) ?? "Unavailable") : "")),
    f.from && "From " + f.from,
    f.to && "Through " + f.to,
    f.blocked && "Blocked",
    f.dependencies && "Has dependencies",
  ].filter(Boolean);
  return (
    <div className="mb-4">
      <div className="flex flex-wrap gap-2 items-center max-sm:[&>button]:min-h-11">
        <input
          className="input min-w-0 max-w-full sm:max-w-64"
          type="search"
          placeholder="Search work or goals"
          aria-label="Search work or goals"
          maxLength={150}
          value={f.search ?? ""}
          onChange={(e) => update("search", e.target.value)}
        />
        <button
          aria-pressed={!!f.mine}
          className={f.mine ? "btn btn-ink btn-sm" : "btn btn-line btn-sm"}
          onClick={() => update("mine", !f.mine)}
        >
          My work
        </button>
        <button aria-expanded={open} className="btn btn-line btn-sm" onClick={() => toggle(!open)}>
          Personal filters
        </button>
        {active && (
          <button className="btn btn-line btn-sm" onClick={() => set({})}>
            Reset personal filters
          </button>
        )}
        {views.map((v) => (
          <button key={v.id} className="btn btn-line btn-sm max-w-full truncate" onClick={() => set(v.filters)}>
            {v.name}
          </button>
        ))}
      </div>
      {active && (
        <p className="caption mt-2">Only you see these filters{summary.length ? " · " + summary.join(" · ") : ""}</p>
      )}
      {open && (
        <div className="mt-3 card p-4 grid gap-3">
          <p className="caption">
            Filter your own view of this roadmap. My work includes anything you own or are assigned to.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {selects.map(([key, label, options]) => (
              <label key={key} className="field min-w-0">
                {label}
                <select className="input w-full" value={f[key] ?? ""} onChange={(e) => update(key, e.target.value)}>
                  <option value="">Any</option>
                  {f[key] && !options.has(f[key]!) && <option value={f[key]}>Unavailable</option>}
                  {Array.from(options).map(([id, text]) => (
                    <option key={id} value={id}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {(["from", "to"] as const).map((k) => (
              <label key={k} className="field min-w-0">
                {k === "from" ? "Overlaps from" : "Through"}
                <input type="date" className="input" value={f[k] ?? ""} onChange={(e) => update(k, e.target.value)} />
              </label>
            ))}
          </div>
          {invalid && <p role="alert">Choose an end date on or after the start.</p>}
          <div className="flex flex-wrap gap-4">
            {(["blocked", "dependencies"] as const).map((k) => (
              <label key={k}>
                <input type="checkbox" checked={!!f[k]} onChange={(e) => update(k, e.target.checked)} />{" "}
                {k === "blocked" ? "Blocked only" : "Has dependencies"}
              </label>
            ))}
          </div>
          <form
            className="flex gap-2 flex-wrap"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim() || invalid || !active || change.isPending) return;
              change.mutate(
                { name: name.trim(), roadmapId, filters: f },
                {
                  onSuccess: () => {
                    setName("");
                    toast.success("Personal view saved.");
                  },
                },
              );
            }}
          >
            <input
              className="input sm:max-w-64"
              maxLength={120}
              placeholder="Personal view name"
              aria-label="Personal view name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="btn btn-ink" disabled={invalid || !name.trim() || !active || change.isPending}>
              Save personal view
            </button>
          </form>
          {list.isError && (
            <button className="btn btn-line" onClick={() => list.refetch()}>
              Retry loading personal views
            </button>
          )}
          {views.map((v) => (
            <div key={v.id} className="flex gap-2 justify-between items-center">
              <span className="break-all">{v.name}</span>
              <button
                className="btn btn-line btn-sm"
                disabled={change.isPending}
                aria-label={"Remove personal view " + v.name}
                onClick={() => change.mutate(v.id)}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
