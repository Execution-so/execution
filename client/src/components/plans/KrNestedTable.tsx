import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useInitiatives, type KeyResult, type Objective } from "@/hooks/use-api";
import { KR_STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { initiativeStatusLabel, type InitiativeStatusEnum } from "@/lib/initiative-status-tone";
import { planDetailCopy } from "@/lib/copy/planDetail";
import { krDetailCopy } from "@/lib/copy/krDetail";
import { useKrRollUps } from "@/edition";

const copy = planDetailCopy.nested;
const pct = (v: string | number | null | undefined) => `${Math.round(Number(v || 0))}%`;

/**
 * One table: each Objective of the plan, its Key Results, under each Key
 * Result the rows the edition adds and the Initiatives linked to it.
 * Objectives open, everything deeper closed.
 *
 * ponytail: reads the workspace wide initiatives list (cached by the
 * Initiatives page); a plan scoped read if workspaces outgrow it.
 */
export function KrNestedTable({
  workspaceId,
  planId,
  objectives,
  measuresOnly,
}: {
  workspaceId: string;
  planId: string;
  objectives: Objective[];
  /** A quick start plan: its one objective is not named on the page. */
  measuresOnly: boolean;
}) {
  const rollUps = useKrRollUps(workspaceId, planId);
  const { data: initiativesData } = useInitiatives(workspaceId);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (key: string, was: boolean) => setOpen((o) => ({ ...o, [key]: !was }));
  const initiativesOf = (krId: string) =>
    (initiativesData?.initiatives ?? []).filter((i) => i.keyResultIds?.includes(krId));

  const row = (
    key: string,
    depth: number,
    cells: { name: string; type: string; place?: string; status?: string; progress: string },
    expanded?: boolean,
  ) => (
    <tr key={key} className="border-t border-(--rule)">
      <td className="py-2 pr-4" style={{ paddingLeft: 12 + depth * 20 }}>
        {expanded === undefined ? (
          <span className="block break-words" style={{ paddingLeft: 20 }}>
            {cells.name}
          </span>
        ) : (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => toggle(key, expanded)}
            className="flex items-start gap-1.5 text-left cursor-pointer"
          >
            <ChevronRight
              size={14}
              aria-hidden="true"
              className="mt-1 shrink-0 text-(--ink-3) transition-transform"
              style={{ transform: expanded ? "rotate(90deg)" : undefined }}
            />
            <span className="break-words">{cells.name}</span>
          </button>
        )}
      </td>
      <td className="caption py-2 pr-4">{cells.type}</td>
      {rollUps && <td className="caption py-2 pr-4">{cells.place}</td>}
      <td className="py-2 pr-4">{cells.status}</td>
      <td className="mono py-2 pr-3 text-right">{cells.progress}</td>
    </tr>
  );

  // A Key Result row, then (when open) the rows under it and its Initiatives.
  // `path` holds the ancestors, which also stops a loop.
  const krRows = (kr: KeyResult, depth: number, path: string, place?: string): ReactNode[] => {
    const key = `${path}/${kr.id}`;
    const kids = (rollUps?.rowsOf(kr.id) ?? []).filter((c) => !key.split("/").includes(c.kr.id));
    const inits = initiativesOf(kr.id);
    const expandable = kids.length + inits.length > 0;
    const isOpen = open[key] ?? false;
    const out: ReactNode[] = [
      row(
        key,
        depth,
        {
          name: kr.title,
          type: copy.types.keyResult,
          place,
          status: KR_STATUS_LABELS[kr.status] ?? kr.status,
          // Nobody measured it yet: no percent, never 0%.
          progress: kr.baseline != null && kr.currentValue != null ? pct(kr.progressPercentage) : krDetailCopy.empty.noBaseline,
        },
        expandable ? isOpen : undefined,
      ),
    ];
    if (!isOpen) return out;
    for (const c of kids) out.push(...krRows(c.kr, depth + 1, key, c.place));
    for (const i of inits)
      out.push(
        row(`${key}/i:${i.id}`, depth + 1, {
          name: i.title,
          type: copy.types.initiative,
          status: initiativeStatusLabel(i.status as InitiativeStatusEnum),
          progress: pct(i.progressPercentage),
        }),
      );
    return out;
  };

  return (
    <div className="tbl card">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{rollUps?.caption ?? copy.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="th">{copy.columns.name}</th>
            <th scope="col" className="th">{copy.columns.type}</th>
            {rollUps && <th scope="col" className="th">{rollUps.label}</th>}
            <th scope="col" className="th">{copy.columns.status}</th>
            <th scope="col" className="th text-right">{copy.columns.progress}</th>
          </tr>
        </thead>
        <tbody>
          {objectives.flatMap((obj) => {
            const krs = (obj.keyResults ?? []).flatMap((kr) =>
              krRows(kr, measuresOnly ? 0 : 1, obj.id),
            );
            if (measuresOnly) return krs;
            const isOpen = open[obj.id] ?? true;
            return [
              row(
                obj.id,
                0,
                { name: obj.title, type: copy.types.objective, progress: pct(obj.progressPercentage) },
                (obj.keyResults ?? []).length > 0 ? isOpen : undefined,
              ),
              ...(isOpen ? krs : []),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
