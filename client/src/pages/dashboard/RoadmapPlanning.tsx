import { ReviewButton } from "@/components/roadmap/RoadmapReview";
import { useState } from "react";
import { Link } from "wouter";
import { ArrowDown, ArrowUp, CalendarDays } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { useInitiatives, useWorkspaceKeyResults } from "@/hooks/use-api";
import { useAssignableTeams } from "@/hooks/use-assignable-teams";
import { usePlanningBoard } from "@/hooks/use-roadmap-planning";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { horizons, type PlanningAction, type PlanningItem } from "@shared/roadmap-planning";

type Mode = "idea" | "milestone" | "rank" | "schedule" | "remove";
type FormState = { mode: Mode; item?: PlanningItem; revision: number };
type Horizon = (typeof horizons)[number];

export default function RoadmapPlanning() {
  const { currentWorkspace } = useAuth();
  return currentWorkspace ? (
    <WorkspacePlanning
      key={currentWorkspace.id}
      ws={currentWorkspace.id}
      canEdit={!!currentWorkspace.role && currentWorkspace.role !== "viewer"}
    />
  ) : null;
}

function WorkspacePlanning({ ws, canEdit }: { ws: string; canEdit: boolean }) {
  const { board, save } = usePlanningBoard(ws);
  const goals = useWorkspaceKeyResults(ws);
  const { teams } = useAssignableTeams();
  const work = useInitiatives(ws);
  const [form, setForm] = useState<FormState | null>(null);
  if (board.isError)
    return (
      <p role="alert">
        Priorities could not load.{" "}
        <button className="btn btn-line" onClick={() => board.refetch()}>
          Try again
        </button>
      </p>
    );
  if (!board.data) return <p role="status">Loading priorities…</p>;
  const { items, revision } = board.data;
  const milestones = items.filter((i) => i.kind === "milestone").sort((a, b) => a.date.localeCompare(b.date));
  const ranked = new Set(items.map((i) => i.initiativeId));
  const initiatives = work.data?.initiatives ?? [];
  const available = initiatives.filter((i) => !ranked.has(i.id));
  const linked = new Map(initiatives.map((i) => [i.id, i]));
  const open = (mode: Mode, item?: PlanningItem) => {
    save.reset();
    setForm({ mode, item, revision });
  };
  const submit = (change: PlanningAction) => {
    if (!canEdit || save.isPending) return;
    save.mutate(
      { revision: form?.revision ?? revision, change },
      {
        onSuccess: () => {
          setForm(null);
          toast.success(
            change.action === "schedule"
              ? "Initiative scheduled."
              : change.action === "move"
                ? "Priority updated. Dates unchanged."
                : "Plan updated.",
          );
        },
      },
    );
  };
  const current = form?.item;
  const removeLabel = current?.kind === "milestone" ? "Remove milestone" : "Remove priority";
  const removeDescription = current?.kind === "milestone"
    ? "This removes the milestone from this board and all workspace timelines."
    : current?.initiativeId
      ? "This removes the priority from this board. The initiative stays on the timeline."
      : "This removes the unscheduled idea from this board.";
  const labels: Record<Mode, string> = {
    idea: current?.initiativeId ? "Edit priority" : current ? "Edit idea" : "New idea",
    milestone: current ? "Edit milestone" : "New milestone",
    rank: "Rank existing initiative",
    schedule: "Schedule initiative",
    remove: removeLabel + "?",
  };
  const actions = (i: PlanningItem) =>
    canEdit && (
      <div className="flex gap-2 flex-wrap">
        {i.kind === "idea" && !i.initiativeId && (
          <button className="btn btn-line btn-sm" onClick={() => open("schedule", i)}>
            Schedule
          </button>
        )}
        <button className="btn btn-line btn-sm" onClick={() => open(i.kind, i)}>
          Edit
        </button>
        <button className="btn btn-line btn-sm" onClick={() => open("remove", i)}>
          Remove
        </button>
      </div>
    );
  const goalId = current?.kind === "idea" ? current.keyResultId : undefined;
  const goalChoices = goals.data?.keyResults ?? [];
  return (
    <div className="grid gap-6 min-w-0">
      <header>
        <Link href="/roadmap" className="caption underline">
          All roadmaps
        </Link>
        <h1 className="mt-2">Priorities and milestones</h1>
        <p className="mt-2 max-w-[65ch] text-(--ink-2)">
          Rank work before committing to dates. Moving a priority leaves its schedule unchanged. Everyone in this
          workspace can see this board.
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          {work.data && (
            <ReviewButton
              ws={ws}
              canEdit={canEdit}
              name="Priorities and milestones"
              planning={items}
              ids={items.flatMap((i) => i.initiativeId && linked.has(i.initiativeId) ? [i.initiativeId] : [])}
            />
          )}
          {canEdit && <>
            <button className="btn btn-ink" onClick={() => open("idea")}>
              New idea
            </button>
            <button className="btn btn-line" onClick={() => open("rank")}>
              Rank existing initiative
            </button>
            <button className="btn btn-line" onClick={() => open("milestone")}>
              New milestone
            </button>
          </>}
        </div>
        {(work.isError || goals.isError) && (
          <p role="alert">
            Some linked work could not load.{" "}
            <button
              className="underline"
              onClick={() => {
                void work.refetch();
                void goals.refetch();
              }}
            >
              Try again
            </button>
          </p>
        )}
      </header>
      <div className="grid grid-cols-1 lg:grid-cols-3 items-start gap-4">
        {horizons.map((h, index) => {
          const column = items.filter((i) => i.kind === "idea" && i.horizon === h);
          return (
            <section key={h} aria-label={h} className="bg-(--paper-2) rounded-xl p-3 min-w-0">
              <h2 className="flex justify-between gap-2 items-center mb-3">
                {h}
                <span className="caption">{column.length}</span>
              </h2>
              {!column.length && (
                <p className="caption pb-4">
                  {
                    [
                      "Work you want to focus on first.",
                      "The next priorities once there’s room.",
                      "Ideas to revisit later.",
                    ][index]
                  }
                </p>
              )}
              <ol className="grid gap-3">
                {column.map((i, pos) => {
                  const initiative = i.initiativeId ? linked.get(i.initiativeId) : null;
                  const title = initiative?.title ?? i.title;
                  const kr = i.kind === "idea" ? goalChoices.find((g) => g.id === i.keyResultId) : undefined;
                  const move = (horizon: Horizon, rank: number) => submit({ action: "move", id: i.id, horizon, rank });
                  return (
                    <li className="card min-w-0 p-3 grid gap-2" key={i.id}>
                      <div className="flex gap-1 justify-between items-center flex-wrap">
                        <span className="eyebrow">
                          #{pos + 1} · {i.initiativeId ? "Initiative" : "Idea"}
                        </span>
                        {canEdit && (
                          <div className="flex gap-1">
                            <button
                              className="btn btn-line btn-sm"
                              aria-label={"Move up " + title}
                              disabled={pos === 0 || save.isPending}
                              onClick={() => move(h, pos)}
                            >
                              <ArrowUp size={15} />
                            </button>
                            <button
                              className="btn btn-line btn-sm"
                              aria-label={"Move down " + title}
                              disabled={pos === column.length - 1 || save.isPending}
                              onClick={() => move(h, pos + 2)}
                            >
                              <ArrowDown size={15} />
                            </button>
                          </div>
                        )}
                      </div>
                      <strong className="wrap-anywhere">
                        {initiative ? (
                          <Link href={"/initiatives/" + initiative.id} className="underline">
                            {title}
                          </Link>
                        ) : (
                          title
                        )}
                      </strong>
                      {i.reason && <p className="text-(--ink-2) wrap-anywhere whitespace-pre-wrap">{i.reason}</p>}
                      {i.initiativeId && !initiative && work.isSuccess && (
                        <p className="caption">Linked initiative unavailable</p>
                      )}
                      {initiative && (
                        <p className="caption">
                          {initiative.startDate} to {initiative.endDate}
                        </p>
                      )}
                      {(initiative?.primaryKrTitle || kr) && (
                        <p className="caption wrap-anywhere">Goal · {initiative?.primaryKrTitle ?? kr?.title}</p>
                      )}
                      {canEdit && (
                        <select
                          className="input w-full"
                          aria-label={"Horizon for " + title}
                          value={h}
                          disabled={save.isPending}
                          onChange={(e) => move(e.target.value as Horizon, items.length + 1)}
                        >
                          {horizons.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      )}
                      {actions(i)}
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
      <section>
        <h2 className="mb-3">Milestones</h2>
        {milestones.length === 0 && (
          <p className="caption">Add launch dates and checkpoints to display on your workspace timelines.</p>
        )}
        {milestones.map((i) => (
          <div key={i.id} className="flex flex-wrap gap-4 items-center py-4 border-t border-(--rule)">
            <span className="flex gap-2 items-center">
              <CalendarDays size={16} />
              {i.date}
            </span>
            <div className="flex-1 min-w-40 wrap-anywhere">
              <strong>{i.title}</strong>
              <p className="caption">{i.reason}</p>
            </div>
            {actions(i)}
          </div>
        ))}
      </section>
      <Dialog
        open={!!form}
        onOpenChange={(v) => {
          if (!v && !save.isPending) setForm(null);
        }}
      >
        {form && (
          <DialogContent className="max-h-[90dvh] overflow-auto">
            <DialogTitle>{labels[form.mode]}</DialogTitle>
            <DialogDescription>
              {form.mode === "remove"
                ? removeDescription
                : form.mode === "schedule"
                  ? "Create an initiative owned by you. Its priority and reason stay on this board."
                  : form.mode === "milestone"
                    ? "Mark a date on workspace timelines. Milestones stay off public links."
                    : "Choose a horizon without changing delivery dates."}
            </DialogDescription>
            {current && ["remove", "schedule"].includes(form.mode) && (
              <strong className="wrap-anywhere">{current.title}</strong>
            )}
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                const read = (k: string) => String(fields.get(k) ?? "").trim();
                const title = read("title"),
                  reason = read("reason"),
                  horizon = read("horizon") as Horizon,
                  keyResultId = read("keyResultId");
                if (form.mode === "remove" && current) return submit({ action: "remove", id: current.id });
                if (form.mode === "schedule" && current)
                  return submit({
                    action: "schedule",
                    id: current.id,
                    keyResultId,
                    teamId: read("teamId") || undefined,
                    startDate: read("startDate"),
                    endDate: read("endDate"),
                  });
                if (form.mode === "rank")
                  return submit({ action: "rank", initiativeId: read("initiativeId"), horizon, reason });
                const item =
                  form.mode === "milestone"
                    ? { kind: "milestone" as const, title, reason, date: read("date") }
                    : {
                        kind: "idea" as const,
                        title,
                        reason,
                        horizon,
                        keyResultId: current?.initiativeId ? goalId : keyResultId || undefined,
                      };
                submit(current ? { action: "edit", id: current.id, item } : { action: "add", item });
              }}
            >
              {form.mode === "rank" && (
                <label className="field">
                  Initiative
                  <select required name="initiativeId" className="input">
                    <option value="">{available.length ? "Select initiative" : "No unranked initiatives"}</option>
                    {available.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {["idea", "milestone"].includes(form.mode) && (
                <label className="field">
                  Title
                  <input
                    required
                    minLength={2}
                    maxLength={255}
                    className="input"
                    readOnly={!!current?.initiativeId}
                    name="title"
                    defaultValue={
                      current?.initiativeId
                        ? (linked.get(current.initiativeId)?.title ?? current.title)
                        : current?.title
                    }
                  />
                </label>
              )}
              {form.mode === "milestone" && (
                <label className="field">
                  Milestone date
                  <input
                    required
                    type="date"
                    name="date"
                    className="input"
                    defaultValue={current?.kind === "milestone" ? current.date : ""}
                  />
                </label>
              )}
              {["idea", "rank"].includes(form.mode) && (
                <label className="field">
                  Horizon
                  <select
                    name="horizon"
                    className="input"
                    defaultValue={current?.kind === "idea" ? current.horizon : "Next"}
                  >
                    {horizons.map((h) => (
                      <option key={h}>{h}</option>
                    ))}
                  </select>
                </label>
              )}
              {(form.mode === "schedule" || (form.mode === "idea" && !current?.initiativeId)) && (
                <>
                  <label className="field">
                    Key Result
                    <select
                      required={form.mode === "schedule"}
                      key={String(goals.isSuccess)}
                      name="keyResultId"
                      className="input"
                      defaultValue={goalId ?? ""}
                    >
                      <option value="">{form.mode === "schedule" ? "Choose a Key Result" : "Choose later"}</option>
                      {goalChoices.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.planName} · {k.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  {goals.isSuccess && !goalChoices.length && (
                    <Link href="/plans" className="underline">
                      Create a Key Result in Plans
                    </Link>
                  )}
                </>
              )}
              {form.mode === "schedule" && (
                <>
                  {teams.length > 1 && (
                    <label className="field">
                      Team
                      <select className="input" name="teamId" required defaultValue="">
                        <option value="">Choose team</option>
                        {teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="field">
                    Start date
                    <input type="date" name="startDate" required className="input" />
                  </label>
                  <label className="field">
                    End date
                    <input type="date" name="endDate" required className="input" />
                  </label>
                </>
              )}
              {!["schedule", "remove"].includes(form.mode) && (
                <label className="field">
                  Why this matters
                  <textarea
                    className="input h-auto"
                    name="reason"
                    rows={3}
                    maxLength={2000}
                    defaultValue={current?.reason}
                  />
                </label>
              )}
              {form.revision !== revision ? (
                <p role="alert">The plan changed. Close this form and review the new plan first.</p>
              ) : (
                save.isError && <p role="alert">{save.error.message.replace(/^\d+: /, "")}</p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="btn btn-line" disabled={save.isPending} onClick={() => setForm(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-ink" disabled={save.isPending || form.revision !== revision}>
                  {form.mode === "remove" ? removeLabel : form.mode === "schedule" ? "Create initiative" : "Save"}
                </button>
              </div>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
