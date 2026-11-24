import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * ActivityHeatmap - rows x N cells, intensity 0..4 stepped on the accent.
 *
 * Pure visual primitive: data in (rows[]), DOM out. No state, no fetching,
 * no frame (the card that mounts it owns the `.card` and the heading, as
 * DriftTrendChart does for DriftTrendCard).
 *
 * Each row is a `100px 1fr` grid from `sm` up: a right-aligned `.caption`
 * label and a strip of cells that stretches to fill the width. On a phone
 * the label stacks above the strip (14 cells at a 22px minimum height and a
 * 1.4 ratio overlapped inside a 215px strip at 393), and cells size from
 * the track alone. The strip's column count
 * is the longest row, so shorter rows leave trailing cells empty. That
 * count is data (the days window), so it rides on the `--cols` CSS variable
 * that the grid template reads; it is the only inline value.
 *
 * Cell steps (DESIGN.md 0.2 tokens, opacity via the Tailwind 4 `/NN`
 * modifier, the same form ProductPage uses):
 *   0 -> paper-2 on a rule border (no activity)
 *   1 -> accent at 20%
 *   2 -> accent at 40%
 *   3 -> accent at 60%
 *   4 -> accent, full
 */
export interface ActivityHeatmapRow {
  name: string;
  cells: number[]; // 0..4
}

export interface ActivityHeatmapProps {
  rows: ActivityHeatmapRow[];
  className?: string;
}

const CELL_CLASS = [
  "border-(--rule) bg-(--paper-2)",
  "border-(--ed-accent-rule) bg-(--ed-accent)/20",
  "border-(--ed-accent-rule) bg-(--ed-accent)/40",
  "border-(--ed-accent) bg-(--ed-accent)/60",
  "border-(--ed-accent) bg-(--ed-accent)",
] as const;

function clampIntensity(level: number): number {
  return Math.max(0, Math.min(4, Math.round(level)));
}

export function ActivityHeatmap({ rows, className }: ActivityHeatmapProps) {
  const longestRow = rows.reduce((max, r) => Math.max(max, r.cells.length), 0);

  return (
    <div
      data-testid="activity-heatmap"
      data-rows={rows.length}
      data-cells-per-row={longestRow}
      className={cn("flex w-full flex-col gap-1.5", className)}
      role="img"
      aria-label={`Activity heatmap, ${rows.length} ${rows.length === 1 ? "row" : "rows"}, up to ${longestRow} cells per row`}
      style={{ "--cols": Math.max(1, longestRow) } as CSSProperties}
    >
      {rows.map((row, rowIdx) => (
        <div
          key={`${row.name}-${rowIdx}`}
          data-testid="activity-heatmap-row"
          className="grid grid-cols-1 gap-1 sm:grid-cols-[100px_1fr] sm:items-center sm:gap-3"
        >
          <span className="caption truncate font-medium sm:text-right">{row.name}</span>
          <div className="grid grid-cols-[repeat(var(--cols),minmax(0,1fr))] gap-[5px]">
            {row.cells.map((cell, cellIdx) => {
              const clamped = clampIntensity(cell);
              return (
                <div
                  key={cellIdx}
                  data-testid="activity-heatmap-cell"
                  data-intensity={clamped}
                  className={cn("aspect-[1.4/1] rounded-(--r-sm) border", CELL_CLASS[clamped])}
                />
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
