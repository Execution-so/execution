import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PaceContext } from "@/layouts/pace-context";
import { useWorkspaceLocked } from "@/edition";
import { usePaceEnabled } from "@/hooks/use-pace-enabled";
import { apiRequest } from "@/lib/queryClient";
import { todayLocal } from "@shared/roadmap-board-columns";
import { paceBrief, planningSummary, reviewFacts, type RoadmapReview } from "@shared/roadmap-review";
import type { PlanningItem } from "@shared/roadmap-planning";
import { Delivery, ImpactPanel, Outcomes, WorkLink } from "./ReviewEvidence";

type Scope = {
  ws: string;
  ids: string[];
  name: string;
  roadmapId?: string;
  planning?: PlanningItem[];
  canEdit: boolean;
  onSend?: () => void;
};
const sections = ["Briefing", "Delivery", "Impact", "Key Results", "History"];

export function ReviewButton(props: Scope) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="btn btn-line btn-sm">
          <ClipboardList size={15} aria-hidden />
          {props.roadmapId || props.planning ? "Review roadmap" : "Review initiative"}
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl w-[calc(100%-1rem)] max-h-[92dvh] p-4 sm:p-6 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl bg-(--paper)">
        <div className="pr-7">
          <DialogTitle>Roadmap review</DialogTitle>
          <DialogDescription className="mt-1 wrap-anywhere">
            {props.name} ·{" "}
            {props.planning
              ? "Ranked initiatives and planning activity"
              : props.roadmapId
                ? "Work in this view"
                : "Selected initiative"}
            . Only visible to workspace members.
          </DialogDescription>
        </div>
        <ReviewBody
          {...props}
          key={props.ws}
          close={() => {
            setOpen(false);
            props.onSend?.();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ReviewBody({ ws, ids, name, roadmapId, planning, canEdit, close }: Scope & { close: () => void }) {
  const locked = useWorkspaceLocked();
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState("Briefing");
  const selected = Array.from(new Set(ids)).sort();
  const url = "/api/workspaces/" + ws + "/roadmaps/workspace/review";
  const request = { initiativeIds: selected, roadmapId, planning: !!planning, days };
  const query = useQuery<RoadmapReview>({
    queryKey: [url, request],
    queryFn: async () => (await (await apiRequest("POST", url, request)).json()).data,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    enabled: selected.length <= 1000,
  });
  const data = query.data;
  if (selected.length > 1000) return <p>Filter to 1,000 initiatives or fewer to open a review.</p>;
  if (query.isError)
    return (
      <p role="alert">
        Could not load this review. A linked initiative may have changed.{" "}
        <button className="underline" onClick={() => query.refetch()}>
          Try again
        </button>
      </p>
    );
  if (!data) return <p role="status">Gathering roadmap evidence…</p>;
  return (
    <Tabs value={tab} onValueChange={setTab} className="flex flex-col min-h-0 min-w-0 gap-3">
      <TabsList aria-label="Roadmap review sections" className="flex flex-wrap justify-start h-auto shrink-0 gap-1">
        {sections.map((s) => (
          <TabsTrigger key={s} value={s} className="px-2 sm:px-3">
            {s}
          </TabsTrigger>
        ))}
      </TabsList>
      <div className="min-h-0 overflow-y-auto wrap-anywhere pr-1" key={tab}>
        <TabsContent value="Briefing">
          <Briefing {...{ data, days, planning, close, setTab, name, locked }} />
        </TabsContent>
        <TabsContent value="Delivery">
          <Delivery data={data} />
        </TabsContent>
        <TabsContent value="Impact">
          <ImpactPanel data={data} />
        </TabsContent>
        <TabsContent value="Key Results">
          <Outcomes data={data} ws={ws} canEdit={canEdit && !locked} refresh={query.refetch} />
        </TabsContent>
        <TabsContent value="History">
          <label className="flex items-center gap-2 mb-3">
            Show changes
            <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 30, 90].map((n) => (
                <option key={n} value={n}>
                  Last {n} days
                </option>
              ))}
            </select>
          </label>
          {!data.changes.length && <p>Shared edits appear here. No changes were recorded in this period.</p>}
          {data.moreHistory && (
            <p className="caption">
              Showing the latest 100 changes. Choose a shorter period or filter the roadmap to narrow the results.
            </p>
          )}
          <ol>
            {data.changes.map((c) => (
              <li key={c.id} className="py-3 border-b">
                <p className="caption">
                  <time dateTime={c.at}>{new Date(c.at).toLocaleString()}</time> · {c.actor}
                </p>
                <strong>{c.action}</strong> · {c.subject}
                {c.detail && <p className="text-(--ink-2)">{c.detail}</p>}
              </li>
            ))}
          </ol>
        </TabsContent>
      </div>
      <div className="caption flex items-center justify-between gap-2">
        As of {new Date(data.asOf).toLocaleTimeString()}{" "}
        <button className="underline" disabled={query.isFetching} onClick={() => query.refetch()}>
          {query.isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </Tabs>
  );
}

function Briefing({
  data,
  days,
  planning,
  close,
  setTab,
  name,
  locked,
}: {
  locked: boolean;
  data: RoadmapReview;
  days: number;
  planning?: PlanningItem[];
  close: () => void;
  setTab: (tab: string) => void;
  name: string;
}) {
  const pace = useContext(PaceContext);
  const enabled = usePaceEnabled() && !locked;
  const today = todayLocal();
  const facts = reviewFacts(data, today);
  const attention = Array.from(new Set([...facts.blocked, ...facts.overdue]));
  const plan = planning && planningSummary(planning, data.work, today);
  const prompt = paceBrief(data, today, days, name, plan);
  const count = (n: number, what: string) => n + " " + what + (n === 1 ? "" : "s");
  return (
    <div className="grid gap-4 min-w-0">
      <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
        {[
          ["Delivery", facts.completed + " / " + data.work.length, "Completed"],
          [
            "Impact",
            String(facts.conflicts.length),
            facts.conflicts.length === 1 ? "Handoff at risk" : "Handoffs at risk",
          ],
          ["Key Results", String(data.outcomes.length), data.outcomes.length === 1 ? "Key Result" : "Key Results"],
          [
            "History",
            String(data.changes.length) + (data.moreHistory ? "+" : ""),
            (data.changes.length === 1 ? "change" : "changes") + " · " + days + "d",
          ],
        ].map(([section, n, title]) => (
          <button key={title} className="card p-3 text-left hover:bg-(--paper-2)" onClick={() => setTab(section)}>
            <span className="block text-xl tabular-nums font-medium">{n}</span>{" "}
            <span className="caption">{title}</span>
          </button>
        ))}
      </div>
      {!data.work.length ? (
        <p>Choose a view with initiatives to review delivery and dependencies.</p>
      ) : (
        <p>
          {count(facts.done, "completed task")} · {count(facts.merged, "task-linked merge")} ·{" "}
          {count(facts.unmeasured.length, "Key Result")} without shared check-ins
        </p>
      )}
      {plan && (
        <section>
          <h3>Planning</h3>
          <p>
            {count(plan.unscheduled, "unscheduled idea")} · {count(plan.milestones.length, "milestone")}
          </p>
          {plan.priorities.map((p) => (
            <p key={p.id}>
              {p.rank} · {p.title} ({p.kind})
            </p>
          ))}
          {plan.upcoming.slice(0, 3).map((i) => (
            <p key={i.id}>
              {i.date} · {i.title}
            </p>
          ))}
        </section>
      )}
      {!!data.work.length && (
        <section>
          <h3>Needs attention</h3>
          {!attention.length && !facts.conflicts.length && (
            <p className="caption">No blocked work, overdue dates or risky handoffs found.</p>
          )}
          {attention.map((w) => (
            <p key={w.id} className="py-1">
              <WorkLink item={w} /> · {w.status === "blocked" ? "Blocked" : "Overdue"} · due {w.endDate}
            </p>
          ))}
          {facts.conflicts.map(({ from, to }) => (
            <p key={from.id + to.id} className="py-1">
              <WorkLink item={to} /> waits on <WorkLink item={from} /> ·{" "}
              {from.status === "blocked" ? "Blocked" : from.endDate < today ? "Overdue" : "Dates overlap"}
            </p>
          ))}
          {!!facts.conflicts.length && (
            <button className="underline" onClick={() => setTab("Impact")}>
              Model a delay
            </button>
          )}
        </section>
      )}
      {data.changes.length > 0 && (
        <section>
          <h3>Latest changes</h3>
          {data.changes.slice(0, 3).map((c) => (
            <p className="py-1" key={c.id}>
              {c.action} · {c.subject} {c.detail && "· " + c.detail}
            </p>
          ))}
        </section>
      )}
      {enabled && pace && (data.work.length > 0 || data.changes.length > 0 || !!planning?.length) && (
        <details className="card p-3 min-w-0">
          <summary className="cursor-pointer font-medium">Ask Pace for a briefing</summary>
          <p className="caption my-2">
            Review the selection below before sending it to Pace. It can include dependencies outside the current
            filters. No request is sent until you choose Send to Pace.
          </p>
          <div className="text-sm whitespace-pre-wrap max-h-48 overflow-y-auto mb-3">{prompt}</div>
          <button
            className="btn btn-ink btn-sm"
            onClick={() => {
              close();
              pace.openChat(prompt);
            }}
          >
            Send to Pace
          </button>
        </details>
      )}
    </div>
  );
}
