import { krStatusEnum } from "@shared/schema";
import type { KeyResult, Objective } from "@/hooks/use-api";
import { KR_STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { planDetailCopy } from "@/lib/copy/planDetail";
import { formatKRValue, krValueLabel } from "@/lib/utils";
import { krDetailCopy } from "@/lib/copy/krDetail";

const BAR_TONE: Record<string, string> = { at_risk: "caution", behind: "drift" };

/**
 * A plan's Key Results in one read only column per status, in the schema's
 * order. No drag: a check-in recomputes the status, so a dropped card would
 * move back.
 */
export function KrBoard({
  objectives,
  measuresOnly,
  onOpen,
}: {
  objectives: Objective[];
  /** A quick start plan: its one objective is not named on the page. */
  measuresOnly: boolean;
  onOpen: (kr: KeyResult, objectiveTitle: string) => void;
}) {
  const cards = objectives.flatMap((obj) => (obj.keyResults ?? []).map((kr) => ({ kr, obj })));
  return (
    <div className="tbl pb-2">
      <div className="grid grid-cols-[repeat(5,minmax(190px,1fr))] gap-3">
        {krStatusEnum.enumValues.map((status) => {
          const inColumn = cards.filter((c) => c.kr.status === status);
          return (
            <section key={status} data-testid={`kr-board-column-${status}`} className="min-w-0">
              <h3 className="eyebrow mb-2 flex justify-between gap-2">
                <span>{KR_STATUS_LABELS[status]}</span>
                <span>{inColumn.length}</span>
              </h3>
              {inColumn.length === 0 ? (
                <p className="caption">{planDetailCopy.board.emptyColumn}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {inColumn.map(({ kr, obj }) => {
                    const pct = Math.round(Number(kr.progressPercentage || 0));
                    // Nobody measured it yet: the value says so, and there is no percent.
                    const measured = kr.baseline != null && kr.currentValue != null;
                    return (
                      <li key={kr.id}>
                        <button
                          type="button"
                          data-kr-id={kr.id}
                          onClick={() => onOpen(kr, obj.title)}
                          className="card krrow flex w-full flex-col gap-1.5 p-3 text-left"
                        >
                          <span className="font-medium text-(--ink-1) break-words">{kr.title}</span>
                          {!measuresOnly && <span className="caption break-words">{obj.title}</span>}
                          <span className="caption">{kr.ownerName ?? planDetailCopy.board.noOwner}</span>
                          <span className="bar mt-1 block">
                            <i className={BAR_TONE[kr.status]} style={{ width: `${Math.min(100, pct)}%` }} />
                          </span>
                          <span className="mono caption flex justify-between gap-2">
                            <span>
                              {krValueLabel(kr.currentValue, krDetailCopy.empty.noBaseline)} / {formatKRValue(kr.target)}
                              {kr.unit && kr.unit !== "count" ? ` ${kr.unit}` : ""}
                            </span>
                            {measured && <span>{pct}%</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
