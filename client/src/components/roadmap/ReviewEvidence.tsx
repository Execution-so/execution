import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { krValueSchema } from "@shared/kr-value";
import {
  impact,
  latestDelivery,
  lastEvent,
  activeWork,
  outcomeTrend,
  type Outcome,
  type RoadmapReview,
  type ReviewWork,
} from "@shared/roadmap-review";
import { daysBetween } from "@shared/roadmap-board-columns";
import { toast } from "sonner";

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
export function WorkLink({ item }: { item: ReviewWork }) {
  return (
    <Link href={"/initiatives/" + item.id} className="underline wrap-anywhere">
      {item.title}
    </Link>
  );
}

export function Delivery({ data }: { data: RoadmapReview }) {
  const work = new Map(data.work.map((i) => [i.id, i]));
  const goals = new Map(data.outcomes.map((g) => [g.id, g.title]));
  const tasks = new Map(data.tasks.map((t) => [t.id, t]));
  const external = data.work.filter((w) => w.source || w.link);
  return (
    <div className="grid gap-4">
      <p className="caption">
        Task links connect pull requests to initiatives. A goal match alone is supporting context. A merge does not
        establish a release.
      </p>
      {external.length > 0 && (
        <section>
          <h3>Connected work</h3>
          {external.map((w) => (
            <div className="py-2" key={w.id}>
              <WorkLink item={w} /> ·{" "}
              {w.link ? (
                <a href={w.link} target="_blank" rel="noopener noreferrer" className="underline">
                  {w.source ?? "Open source record"} ↗
                </a>
              ) : (
                w.source
              )}
              <p className="caption">{w.sync ? "Last synced " + shortDate(w.sync) : "No sync time recorded"}</p>
            </div>
          ))}
        </section>
      )}
      <section>
        <h3>Tasks · {data.tasks.length}</h3>
        {!data.tasks.length && <p className="caption">Link tasks to these initiatives to see their status here.</p>}
        {data.tasks.map((t) => (
          <div key={t.id} className="py-2 border-b">
            <p>
              {t.key ? (
                <Link className="underline" href={"/tasks/" + t.key}>
                  {t.key} · {t.title}
                </Link>
              ) : (
                t.title
              )}
            </p>
            <p className="caption">
              {t.status.replaceAll("_", " ")} {t.completedAt && t.status === "done" && shortDate(t.completedAt)} ·{" "}
              <WorkLink item={work.get(t.initiativeId)!} />
            </p>
          </div>
        ))}
      </section>
      <section>
        <h3>Pull requests · {data.pulls.length}</h3>
        {!data.pulls.length && (
          <p className="caption">Pull requests appear here when linked to a task or Key Result.</p>
        )}
        {data.pulls.map((p) => {
          const task = p.taskId ? tasks.get(p.taskId) : null;
          const path = p.repo.split("/").map(encodeURIComponent).join("/");
          return (
            <div className="py-2 border-b" key={p.repo + "#" + p.number}>
              <a
                className="underline"
                href={"https://github.com/" + path + "/pull/" + p.number}
                target="_blank"
                rel="noopener noreferrer"
              >
                {p.repo}#{p.number} · {p.title} ↗
              </a>
              <p className="caption">
                {p.state} · {shortDate(p.mergedAt ?? p.activity)} ·{" "}
                {task ? "Task · " + (task.key ?? task.title) : "Key Result only · " + goals.get(p.goalId!)}
              </p>
            </div>
          );
        })}
      </section>
    </div>
  );
}

function Measurement({ ws, goal, refresh }: { ws: string; goal: Outcome; refresh: () => Promise<unknown> }) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const plans = "/api/workspaces/" + ws + "/plans";
  const url = plans + "/" + goal.planId + "/key-results/" + goal.id + "/checkins";
  const save = useMutation({
    mutationFn: async () => {
      const parsed = krValueSchema.safeParse(Number(value));
      if (!value.trim() || !parsed.success) throw Error("Enter a valid measurement.");
      await apiRequest("POST", url, { newValue: parsed.data });
    },
    onSuccess: async () => {
      setValue("");
      setOpen(false);
      for (const path of [
        plans,
        plans + "/" + goal.planId,
        plans + "/strategy-hierarchy",
        url,
        "/api/workspaces/" + ws + "/initiatives/roadmap-data",
      ]) {
        void qc.invalidateQueries({ queryKey: [path] });
      }
      toast.success("Key Result updated.");
      await refresh();
    },
  });
  return open ? (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <label className="grid gap-1">
        New measurement {goal.unit && "(" + goal.unit + ")"}
        <input
          className="input min-w-0"
          type="number"
          required
          step="0.01"
          value={value}
          disabled={save.isPending}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <p className="caption">
        This updates the shared Key Result for all linked work.
        {goal.baseline === null && " The first measurement sets the baseline."}
      </p>
      {save.isError && <p role="alert">Could not save this measurement. Check the value and try again.</p>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-ink btn-sm" disabled={save.isPending}>
          Save check-in
        </button>
        <button
          type="button"
          className="btn btn-line btn-sm"
          disabled={save.isPending}
          onClick={() => {
            setOpen(false);
            save.reset();
            setValue("");
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  ) : (
    <button className="btn btn-line btn-sm justify-self-start" onClick={() => setOpen(true)}>
      Record check-in
    </button>
  );
}

function DeliveryTiming({ event }: { event: ReturnType<typeof lastEvent> }) {
  if (!event) return null;
  return (
    <p className="caption">
      Latest linked task completion or merge · {shortDate(event.at)}.{" "}
      {event.measured ? "A shared check-in followed." : "No shared check-in since then."}
    </p>
  );
}

export function Outcomes({
  data,
  ws,
  canEdit,
  refresh,
}: {
  data: RoadmapReview;
  ws: string;
  canEdit: boolean;
  refresh: () => Promise<unknown>;
}) {
  const events = latestDelivery(data);
  const linked = new Set(data.outcomes.flatMap((g) => g.initiativeIds));
  const unlinked = data.work.filter((i) => !linked.has(i.id));
  const titles = new Map(data.work.map((i) => [i.id, i.title]));
  return (
    <div className="grid gap-3">
      <p className="caption">
        These are shared Key Results. A change in a metric alone cannot tell us which initiative caused it.
      </p>
      {!data.outcomes.length && <p>Link a Key Result to an initiative to track its progress here.</p>}
      {data.outcomes.map((g) => (
        <section key={g.id} className="card p-4 grid gap-3 min-w-0">
          <div>
            <span className="eyebrow">{outcomeTrend(g)}</span>
            <h3>
              <Link className="underline" href={"/plans/" + g.planId + "?kr=" + g.id}>
                {g.title}
              </Link>
            </h3>
            <p className="caption">{g.initiativeIds.map((id) => titles.get(id)).join(" · ")}</p>
          </div>
          <dl className="grid grid-cols-3 gap-2">
            {[
              ["Baseline", g.baseline],
              ["Current", g.current],
              ["Target", g.target],
            ].map(([name, v]) => (
              <div key={name}>
                <dt className="caption">{name}</dt>
                <dd className="font-medium tabular-nums">
                  {v === null ? "Not set" : Number(v).toLocaleString() + " " + (g.unit ?? "")}
                </dd>
              </div>
            ))}
          </dl>
          <DeliveryTiming event={lastEvent(g, events)} />
          {g.measurements.length ? (
            <div>
              <p className="caption">Recent check-ins · latest first</p>
              <ol className="grid gap-1">
                {g.measurements.map((m, n) => (
                  <li className="flex justify-between gap-2" key={n}>
                    <span>{shortDate(m.at)}</span>
                    <strong>
                      {Number(m.value).toLocaleString()} {g.unit}
                    </strong>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            !g.initiativeIds.some((id) => events.has(id)) && <p className="caption">No shared check-ins yet.</p>
          )}
          {g.source && g.source !== "manual" ? (
            <p className="caption">Updated through {g.source}.</p>
          ) : (
            canEdit && <Measurement ws={ws} goal={g} refresh={refresh} />
          )}
        </section>
      ))}
      {unlinked.map((i) => (
        <p key={i.id}>
          <WorkLink item={i} /> · No linked Key Result
        </p>
      ))}
    </div>
  );
}

export function ImpactPanel({ data }: { data: RoadmapReview }) {
  const [chosen, setChosen] = useState("");
  const [finish, setFinish] = useState("");
  const options = data.work.filter(activeWork);
  const root = options.find((i) => i.id === chosen) ?? options[0];
  if (!root) return <p>Choose active work to preview a delayed finish.</p>;
  const proposed = finish || root.endDate;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(proposed) && proposed >= root.endDate;
  const result = impact([...data.work, ...data.neighbors], data.edges, root.id, valid ? proposed : root.endDate);
  const outside = new Set(data.neighbors.map((i) => i.id));
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 min-w-0">
        Initiative
        <select
          className="input w-full min-w-0"
          value={root.id}
          onChange={(e) => {
            setChosen(e.target.value);
            setFinish("");
          }}
        >
          {options.map((i) => (
            <option key={i.id} value={i.id}>
              {i.title}
            </option>
          ))}
        </select>
      </label>
      <div>
        <h3>Waiting on</h3>
        {!result.waiting.length && <p className="caption">No active prerequisites.</p>}
        {result.waiting.map((i) => (
          <p key={i.id}>
            <WorkLink item={i} /> · {i.status.replaceAll("_", " ")} · due {i.endDate}
            {i.endDate > root.startDate && " · Overlaps start"}
            {outside.has(i.id) && " · Outside this view"}
          </p>
        ))}
      </div>
      <div className="card p-4 grid gap-2 min-w-0">
        <h3>What if this finishes later?</h3>
        <p>Scheduled finish · {root.endDate}</p>
        <label className="grid gap-1 min-w-0">
          Proposed finish
          <input
            type="date"
            className="input min-w-0 w-full"
            value={proposed}
            min={root.endDate}
            max="9999-12-31"
            onChange={(e) => setFinish(e.target.value)}
          />
        </label>
        {!valid ? (
          <p role="alert">Choose the scheduled finish or a later date.</p>
        ) : (
          <p className="caption">
            {daysBetween(root.endDate, proposed)} {daysBetween(root.endDate, proposed) === 1 ? "day" : "days"} later.
            This preview never changes saved dates. It uses spare days between handoffs first and keeps each
            initiative’s duration and any existing overlap.
          </p>
        )}
        {finish && (
          <button className="btn btn-line btn-sm justify-self-start" onClick={() => setFinish("")}>
            Reset date
          </button>
        )}
      </div>
      <h3>Downstream work · {result.affected.length}</h3>
      {result.cycle && <p role="alert">A dependency cycle prevents a reliable projection. Review the links first.</p>}
      {!result.affected.length && <p className="caption">No active work depends on this initiative.</p>}
      {result.affected.map(({ item, direct, days, projectedEnd }) => (
        <div key={item.id} className="border-b pb-2">
          <p className="caption">
            {direct ? "Direct" : "Indirect"}
            {outside.has(item.id) && " · Outside this view"}
          </p>
          <WorkLink item={item} />
          <p>
            Finish · {item.endDate}
            {valid &&
              !result.cycle &&
              (days ? " → " + projectedEnd + " (+" + days + (days === 1 ? " day)" : " days)") : " · Unchanged")}
          </p>
        </div>
      ))}
    </div>
  );
}
