import { X } from "lucide-react";
import { initiativeStatusEnum } from "@shared/schema";
import type { RemovedFilterIds, RoadmapConfig } from "@shared/roadmaps";
import { STATUS_LABELS, barPaletteFor } from "@/components/roadmap/bar-styling";
import { roadmapCopy } from "@/lib/copy/roadmap";

const copy = roadmapCopy.scope;
const KINDS = ["teamIds", "ownerIds", "planIds"] as const;

export type RoadmapScopeLineProps = {
  /** The team switcher's team, or null when it is off or on the default team. */
  teamName: string | null;
  config: RoadmapConfig;
  removed: RemovedFilterIds;
  totalCount?: number;
  visibleCount: number;
  hiddenInactiveCount: number;
  /** Editors only: no handler, no X on the removed chips. */
  onRemoveId?: (kind: keyof RemovedFilterIds, id: string) => void;
  colorBy: RoadmapConfig["colorBy"];
  /** Teams in view, for the team colour legend. */
  teams: { id: string; name: string; color: string | null }[];
  /** Boards: completed or cancelled work the columns leave out. */
  hiddenFinishedCount?: number;
  /** Editors only: shows the hidden finished work. */
  onShowFinished?: () => void;
  /** Off on a board: its columns or stamps already say the status. */
  showStatusLegend?: boolean;
};

const Swatch = ({ color }: { color: string | null }) => (
  <span
    aria-hidden
    data-swatch
    className="inline-block shrink-0 rounded-sm border border-(--rule)"
    style={{ width: 8, height: 8, background: color ?? undefined }}
  />
);

/** D3: one caption line saying what the roadmap shows, then the D10 colour legend. */
export function RoadmapScopeLine({
  teamName,
  config,
  removed,
  totalCount,
  visibleCount,
  hiddenInactiveCount,
  onRemoveId,
  colorBy,
  teams,
  hiddenFinishedCount = 0,
  onShowFinished,
  showStatusLegend = true,
}: RoadmapScopeLineProps) {
  const { statuses, teamIds, ownerIds, planIds } = config.filters;
  const parts = [
    teamName && copy.team(teamName),
    statuses && copy.statuses(statuses.length),
    teamIds && copy.teams(teamIds.length),
    ownerIds && copy.owners(ownerIds.length),
    planIds && copy.plans(planIds.length),
    totalCount && totalCount > visibleCount ? `${visibleCount} of ${totalCount} initiatives shown` : copy.initiatives(visibleCount),
    hiddenInactiveCount > 0 && copy.inactiveHidden(hiddenInactiveCount),
    hiddenFinishedCount > 0 && roadmapCopy.board.hiddenFinished(hiddenFinishedCount),
  ].filter((p): p is string => Boolean(p));
  // An id the user just took out stays in `removed` until the save answers.
  const chips = KINDS.flatMap((kind) =>
    removed[kind].filter((id) => config.filters[kind]?.includes(id)).map((id) => ({ kind, id })),
  );

  return (
    <div className="mb-3 flex flex-col gap-2">
      <p data-testid="roadmap-scope-line" className="caption flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{parts.join(" · ")}</span>
        {chips.map(({ kind, id }) => (
          <span key={`${kind}:${id}`} data-testid="roadmap-removed-chip" className="chip">
            {copy.removed[kind]}
            {onRemoveId && (
              <button
                type="button"
                className="-my-3 -mr-3 inline-flex min-h-11 min-w-11 items-center justify-center"
                aria-label={copy.removeChip(copy.removed[kind])}
                onClick={() => onRemoveId(kind, id)}
              >
                <X size={12} aria-hidden />
              </button>
            )}
          </span>
        ))}
        {hiddenFinishedCount > 0 && onShowFinished && (
          <button type="button" className="btn btn-line btn-sm" onClick={onShowFinished}>
            {roadmapCopy.board.showFinished}
          </button>
        )}
      </p>
      {(showStatusLegend || colorBy === "team") && (
        <ul aria-label={copy.legend} className="caption flex flex-wrap items-center gap-x-4 gap-y-1">
          {colorBy === "team"
            ? teams.map((t) => (
                <li key={t.id} className="inline-flex items-center gap-1.5">
                  <Swatch color={t.color} />
                  {t.name}
                </li>
              ))
            : initiativeStatusEnum.enumValues.map((s) => (
                <li key={s} className="inline-flex items-center gap-1.5">
                  <Swatch color={barPaletteFor(s).rail} />
                  {STATUS_LABELS[s]}
                </li>
              ))}
        </ul>
      )}
    </div>
  );
}
