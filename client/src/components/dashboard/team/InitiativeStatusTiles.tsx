import { Link } from "wouter";
import type { InitiativeCounts } from "@/hooks/use-team-dashboard";

interface Props {
  counts: InitiativeCounts;
  teamId: string;
}

const TILES: Array<{
  key: keyof InitiativeCounts;
  label: string;
  filterValue: string;
  tone: string;
}> = [
  { key: "active", label: "Active", filterValue: "in_progress", tone: "text-primary" },
  { key: "blocked", label: "Blocked", filterValue: "blocked", tone: "text-(--drift)" },
  { key: "planned", label: "Planned", filterValue: "not_started", tone: "text-muted-foreground" },
  { key: "completed", label: "Completed", filterValue: "completed", tone: "text-(--steady)" },
];

export function InitiativeStatusTiles({ counts, teamId }: Props) {
  const allZero =
    counts.active === 0 && counts.blocked === 0 && counts.planned === 0 && counts.completed === 0;

  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {TILES.map((t) => (
          <Link
            key={t.key}
            href={`/initiatives?team=${teamId}&status=${t.filterValue}`}
            className="rounded-lg border border-border bg-card p-4 hover:border-border transition-colors"
          >
            <div className={`text-2xl font-medium ${t.tone}`}>{counts[t.key]}</div>
            <div className="text-xs text-muted-foreground mt-1">{t.label}</div>
          </Link>
        ))}
      </div>
      {allZero && (
        <p className="text-xs text-muted-foreground mt-2">
          Initiatives will appear once they're linked to KRs on this team.
        </p>
      )}
    </div>
  );
}
