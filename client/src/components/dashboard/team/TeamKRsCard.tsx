import { useState } from "react";
import { Link } from "wouter";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useDensity } from "@/hooks/use-density";
import type { TeamKr, KrStatus } from "@/hooks/use-team-dashboard";

const STATUS_STYLE: Record<KrStatus, { label: string; cls: string }> = {
  not_started: { label: "Not started", cls: "bg-muted text-muted-foreground" },
  on_track: { label: "On track", cls: "bg-(--steady-tint) text-(--steady)" },
  at_risk: { label: "At risk", cls: "bg-(--caution-tint) text-(--caution)" },
  behind: { label: "Behind", cls: "bg-(--drift-tint) text-(--drift)" },
  achieved: { label: "Achieved", cls: "bg-(--steady-tint) text-(--steady)" },
};

interface Props {
  keyResults: TeamKr[];
}

function KRRow({ kr }: { kr: TeamKr }) {
  const s = STATUS_STYLE[kr.status];
  return (
    <Link href={`/key-results/${kr.id}`} className="block group">
      <div className="flex items-center gap-3 py-2 border-b border-border last:border-none hover:bg-muted rounded px-1">
        <div className="flex-1 min-w-0">
          <div className="text-sm text-foreground truncate group-hover:text-foreground">{kr.title}</div>
          <div className="text-[11px] text-muted-foreground">{kr.planName}</div>
        </div>
        <div className="w-24">
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary" style={{ width: `${kr.progressPct}%` }} />
          </div>
        </div>
        <div className="w-10 text-right text-xs text-muted-foreground tabular-nums">{kr.progressPct}%</div>
        <span className={`px-2 py-0.5 rounded text-[10px] ${s.cls}`}>{s.label}</span>
      </div>
    </Link>
  );
}

function ObjectiveGroups({ krs }: { krs: TeamKr[] }) {
  const byObjective = new Map<string, TeamKr[]>();
  for (const kr of krs) {
    const key = kr.objectiveTitle;
    if (!byObjective.has(key)) byObjective.set(key, []);
    byObjective.get(key)!.push(kr);
  }
  return (
    <div className="space-y-5">
      {Array.from(byObjective.entries()).map(([objTitle, list]) => (
        <div key={objTitle}>
          <div className="text-xs text-muted-foreground uppercase tracking-wider mb-2">{objTitle}</div>
          <div className="space-y-2">
            {list.map((kr) => <KRRow key={kr.id} kr={kr} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TeamKRsCard({ keyResults }: Props) {
  const density = useDensity();
  const [showPast, setShowPast] = useState(false);

  if (keyResults.length === 0) {
    return (
      <div
        data-testid="team-krs-card"
        className="rounded-2xl border border-border bg-card"
        style={{ padding: density.cardPad }}
      >
        <h3 className="text-sm font-medium text-foreground mb-2">Team Key Results</h3>
        <p className="text-sm text-muted-foreground mb-4">This team has no Key Results yet.</p>
        <div className="flex gap-2">
          <Link
            href="/plans"
            className="px-3 py-1.5 rounded-md bg-primary hover:bg-primary text-sm text-primary-foreground"
          >
            Create Key Result
          </Link>
          <Link
            href="/pace"
            className="px-3 py-1.5 rounded-md border border-border hover:border-border text-sm text-muted-foreground"
          >
            Ask Pace to draft
          </Link>
        </div>
      </div>
    );
  }

  const current = keyResults.filter((kr) => !kr.isPast);
  const past = keyResults.filter((kr) => kr.isPast);

  return (
    <div
      data-testid="team-krs-card"
      className="rounded-2xl border border-border bg-card"
      style={{ padding: density.cardPad }}
    >
      <h3 className="text-sm font-medium text-foreground mb-4">Team Key Results</h3>
      {current.length > 0 ? (
        <ObjectiveGroups krs={current} />
      ) : (
        <p className="text-sm text-muted-foreground">No active-plan Key Results for this team yet.</p>
      )}

      {past.length > 0 && (
        <div className="mt-6 pt-4 border-t border-border">
          <button
            type="button"
            onClick={() => setShowPast((v) => !v)}
            className="flex items-center gap-2 text-xs text-muted-foreground hover:text-muted-foreground transition-colors"
          >
            {showPast ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span className="uppercase tracking-wider">
              Past plans · {past.length} Key Result{past.length === 1 ? "" : "s"}
            </span>
          </button>
          {showPast && (
            <div className="mt-4 opacity-70">
              <ObjectiveGroups krs={past} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
