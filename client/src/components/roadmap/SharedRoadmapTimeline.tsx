import { useLayoutEffect, useRef } from "react";
import { format } from "date-fns";
import type { PublicRoadmap, PublicRoadmapInitiative, PublicRoadmapTeam } from "@shared/shared-roadmap";
import { parseDateOnly } from "@/lib/date-only";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { TEAM_COLORS } from "@/lib/design-tokens";
import { barPaletteFor, STATUS_LABELS } from "./bar-styling";
import {
  INITIATIVE_ROW_HEIGHT,
  KR_LANE_HEADER_HEIGHT,
  MONTH_COL_WIDTH,
  QUARTER_COL_WIDTH,
  WEEK_COL_WIDTH,
  YEAR_COL_WIDTH,
  computeBarPosition,
  computeTimelineRange,
  computeTodayPosition,
  generateColumns,
} from "./timeline-math";

/**
 * The timeline of a shared roadmap: a plain, read only drawing. No click,
 * drag, menu or keyboard handler, and nothing here calls the server. It does
 * not reuse the app's lane and bar components, which carry edit controls.
 */

const copy = roadmapCopy.shared;
type Timeline = Extract<PublicRoadmap, { viewType: "timeline" }>;

const COL_WIDTH = { week: WEEK_COL_WIDTH, month: MONTH_COL_WIDTH, quarter: QUARTER_COL_WIDTH, year: YEAR_COL_WIDTH };
const BAR_HEIGHT = 28;

export const teamColorOf = (t: PublicRoadmapTeam) => t.color ?? TEAM_COLORS[t.paletteIndex % TEAM_COLORS.length];

const day = (iso: string) => format(parseDateOnly(iso), "d MMM yyyy");

/** The screen reader line for a bar or card, so status never rides on colour alone. */
export function srText(i: PublicRoadmapInitiative): string {
  const dates = i.startDate && i.endDate ? copy.dates(day(i.startDate), day(i.endDate)) : copy.noDates;
  return copy.bar(i.title, STATUS_LABELS[i.status] ?? i.status, dates, i.keyResultTitle);
}

/** Fill for a swatch, bar or card dot: the team's colour when colouring by team, else the status colour. */
export function fillOf(i: Pick<PublicRoadmapInitiative, "status" | "team">, colorBy: "status" | "team", teams: PublicRoadmapTeam[]): string {
  const team = colorBy === "team" && i.team !== null ? teams[i.team] : undefined;
  return team ? teamColorOf(team) : barPaletteFor(i.status).bg;
}

export function Swatch({ fill }: { fill: string }) {
  return <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: fill }} />;
}

function rowTitle(row: Timeline["rows"][number], groupBy: Timeline["groupBy"]): string {
  if (row.title) return groupBy === "status" ? (STATUS_LABELS[row.title] ?? row.title) : row.title;
  return groupBy === "none" ? roadmapCopy.rows.all : roadmapCopy.rows.unnamedTeam;
}

export function SharedRoadmapTimeline({ data }: { data: Timeline }) {
  const colW = COL_WIDTH[data.zoom];
  const range = computeTimelineRange(data.rows, new Date().getFullYear());
  const columns = generateColumns(range, data.zoom);
  const areaW = columns.length * colW;
  const todayPx = computeTodayPosition(columns, colW);

  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current && todayPx !== null) box.current.scrollLeft = Math.floor(todayPx / colW) * colW;
  }, [todayPx, colW]);

  // Arrow ends: a header line per row, then one line per initiative, top to bottom.
  const anchors = new Map<string, { x1: number; x2: number; y: number }>();
  let top = 0;
  data.rows.forEach((row) => {
    top += KR_LANE_HEADER_HEIGHT;
    row.initiatives.forEach((init) => {
      const pos = init.startDate && init.endDate ? computeBarPosition(init.startDate, init.endDate, columns, colW) : null;
      if (pos && !anchors.has(init.key)) anchors.set(init.key, { x1: pos.leftPx, x2: pos.leftPx + pos.widthPx, y: top + INITIATIVE_ROW_HEIGHT / 2 });
      top += INITIATIVE_ROW_HEIGHT;
    });
  });

  return (
    <div ref={box} className="overflow-x-auto border border-(--rule) rounded" data-testid="timeline-grid">
      <div className="relative [--left:140px] sm:[--left:260px]" style={{ minWidth: `calc(var(--left) + ${areaW}px)` }}>
        <div className="flex border-b border-(--rule)">
          <div className="sticky left-0 z-10 w-(--left) shrink-0 bg-(--paper)" />
          <div className="flex shrink-0" style={{ width: areaW }}>
            {columns.map((c) => (
              <div key={c.key} className="shrink-0 border-l border-(--rule) px-2 py-1" style={{ width: colW }}>
                <div className="text-xs">{c.label}</div>
                {c.subLabel && <div className="caption">{c.subLabel}</div>}
              </div>
            ))}
          </div>
        </div>

        <div className="relative">
          {data.rows.map((row, r) => {
            const team = row.team !== null ? data.teams[row.team] : undefined;
            return (
              <div key={r}>
                <div className="flex border-b border-(--rule)" style={{ height: KR_LANE_HEADER_HEIGHT }}>
                  <div className="sticky left-0 z-10 w-(--left) shrink-0 bg-(--paper) px-2 py-2">
                    <div className="flex items-center gap-2" id={`shared-row-${r}`} data-testid="row-title">
                      {team && <Swatch fill={teamColorOf(team)} />}
                      <span className="font-medium break-words">{roadmapCopy.rows.header(rowTitle(row, data.groupBy), row.initiatives.length, row.qualifier)}</span>
                    </div>
                  </div>
                  <div className="shrink-0" style={{ width: areaW }} />
                </div>
                <ul aria-labelledby={`shared-row-${r}`} className="m-0 list-none p-0">
                  {row.initiatives.map((init, p) => {
                    const pos = init.startDate && init.endDate ? computeBarPosition(init.startDate, init.endDate, columns, colW) : null;
                    const palette = barPaletteFor(init.status);
                    return (
                      <li key={`${r}-${init.key}-${p}`} className="flex border-b border-(--rule)" style={{ height: INITIATIVE_ROW_HEIGHT }}>
                        <div data-testid="row-title-cell" aria-hidden="true" className="sticky left-0 z-10 flex w-(--left) shrink-0 flex-col justify-center bg-(--paper) px-2">
                          <span className="truncate text-sm">{init.title}</span>
                          <span className="caption truncate">
                            {STATUS_LABELS[init.status] ?? init.status}
                            {init.startDate && init.endDate ? ` · ${copy.dates(day(init.startDate), day(init.endDate))}` : ""}
                          </span>
                        </div>
                        <div className="relative shrink-0" style={{ width: areaW }}>
                          <span className="sr-only">{srText(init)}</span>
                          {pos && (
                            <div
                              aria-hidden="true"
                              title={init.progress === null ? `${init.title}, ${STATUS_LABELS[init.status] ?? init.status}` : `${init.title}, ${STATUS_LABELS[init.status] ?? init.status}, ${copy.progress(init.progress)}`}
                              className="absolute top-2 truncate rounded px-2 text-xs leading-7"
                              style={{
                                left: pos.leftPx,
                                width: pos.widthPx,
                                height: BAR_HEIGHT,
                                background: fillOf(init, data.colorBy, data.teams),
                                border: `1px solid ${palette.border}`,
                                color: palette.fg,
                              }}
                            >
                              {init.title}
                            </div>
                          )}
                          {pos && data.groupBy !== "key_result" && (
                            <div aria-hidden="true" className="caption absolute truncate" style={{ left: pos.leftPx, width: Math.max(pos.widthPx, 120), top: 8 + BAR_HEIGHT + 2 }}>
                              {init.keyResultTitle}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}

          <svg aria-hidden="true" className="pointer-events-none absolute left-(--left) top-0 text-(--ink-3)" width={areaW} height={top}>
            <defs>
              <marker id="shared-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 z" fill="currentColor" />
              </marker>
            </defs>
            {data.dependencies.map((d, i) => {
              const a = anchors.get(d.from);
              const b = anchors.get(d.to);
              if (!a || !b) return null;
              const mid = (a.x2 + b.x1) / 2;
              return (
                <path key={i} d={`M${a.x2},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x1},${b.y}`} fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#shared-arrow)" />
              );
            })}
          </svg>

          {todayPx !== null && (
            <div aria-hidden="true" className="pointer-events-none absolute top-0 bottom-0 left-(--left) border-l-2 border-(--accent)" style={{ marginLeft: todayPx }} title={copy.today} />
          )}
        </div>
      </div>
    </div>
  );
}
