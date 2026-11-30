import { format } from "date-fns";
import type { PublicRoadmap, PublicRoadmapInitiative } from "@shared/shared-roadmap";
import { cardOrder, isOverdue, kanbanColumns, nnlColumnOf, nnlColumns, todayLocal, type InitiativeStatus, type NnlColumn } from "@shared/roadmap-board-columns";
import { parseDateOnly } from "@/lib/date-only";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { STATUS_LABELS } from "./bar-styling";
import { Swatch, fillOf, srText } from "./SharedRoadmapTimeline";

/** The Kanban and Now, Next, Later boards of a shared roadmap: plain text cards, no controls. */

type Board = Extract<PublicRoadmap, { viewType: "kanban" | "now_next_later" }>;
const COLS = ["sm:grid-cols-1", "sm:grid-cols-1", "sm:grid-cols-2", "sm:grid-cols-3", "sm:grid-cols-4", "sm:grid-cols-5"];

const short = (iso: string) => format(parseDateOnly(iso), "MMM d");

export function boardHeadline(data: Board): string {
  const board = roadmapCopy.board;
  if (data.viewType === "kanban") return board.headlineKanban(data.cards.length, data.cards.filter((c) => c.status === "blocked").length);
  const today = todayLocal();
  const count = (col: NnlColumn) => data.cards.filter((c) => nnlColumnOf(c, today) === col).length;
  return board.headlineNnl(count("now"), count("next"), count("later"), data.cards.filter((c) => isOverdue(c, today)).length);
}

export function SharedRoadmapBoard({ data }: { data: Board }) {
  const today = todayLocal();
  const kanban = data.viewType === "kanban";
  const columns: Array<InitiativeStatus | NnlColumn> = kanban ? kanbanColumns(data.statuses) : nnlColumns(data.statuses);
  const labelOf = (c: string) => (kanban ? STATUS_LABELS[c] : roadmapCopy.board.columns[c as NnlColumn]);

  return (
    <div className={`grid grid-cols-1 gap-4 ${COLS[columns.length] ?? COLS[5]}`}>
      {columns.map((col) => {
        const cards = data.cards.filter((c) => (kanban ? c.status === col : nnlColumnOf(c, today) === col)).sort(cardOrder(col));
        return (
          <section key={col} aria-label={roadmapCopy.board.columnLabel(labelOf(col), cards.length)} data-testid="board-column">
            <h2 className="text-sm font-medium">{`${labelOf(col)} · ${cards.length}`}</h2>
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
              {cards.map((c, p) => (
                <Card key={`${c.key}-${p}`} card={c} data={data} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Card({ card, data }: { card: PublicRoadmapInitiative; data: Board }) {
  return (
    <li className="card p-3">
      <span className="sr-only">{srText(card)}</span>
      <div aria-hidden="true">
        <div className="flex items-start gap-2">
          {data.colorBy === "team" && <Swatch fill={fillOf(card, data.colorBy, data.teams)} />}
          <span className="break-words">{card.title}</span>
        </div>
        <div className="caption mt-1">
          {STATUS_LABELS[card.status] ?? card.status}
          {card.startDate && card.endDate && ` · ${roadmapCopy.board.dates(short(card.startDate), short(card.endDate))}`}
          {card.progress !== null && ` · ${roadmapCopy.shared.progress(card.progress)}`}
        </div>
        <div className="caption mt-1 break-words">{card.keyResultTitle}</div>
      </div>
    </li>
  );
}
