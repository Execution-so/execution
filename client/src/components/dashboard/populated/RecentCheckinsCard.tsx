import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { CardFrame } from "./card-frame";

/**
 * RecentCheckinsCard - populated state of the dashboard "Recent KR check-ins"
 * surface. Lists recent KR check-ins in a six column grid with KR title,
 * team, owner, value/target, status, and timing.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 638-730, re-themed on the editorial kit (DESIGN.md 0.5): the frame
 * is `.card` (or nothing when `frame="none"`, the Momentum case), the header
 * is a `.rulehead` with a real h2 and the Export CSV `.btn-line` in its
 * `.actions`, the column header is `.th`, each check-in is a `.row` laid out
 * on the shared grid, statuses are `.stamp-*`. The grid keeps its desktop
 * columns below their width and scrolls sideways inside the kit `.tbl`
 * wrapper (DESIGN.md overflow wrappers). No inline style at all (DESIGN.md
 * 0.6); the Settings density pref no longer reaches this card, the kit
 * `.row` rhythm is fixed.
 *
 * The "Export CSV" header button hits
 * `/api/workspaces/:id/dashboard/kr-checkins.csv` and triggers a
 * client-side blob download. Errors surface via Sonner toast.
 *
 * Empty state: when `checkins.length === 0` we show "No check-ins this week."
 * with an Update KR CTA button.
 */

export interface RecentCheckinRow {
  id: string;
  krTitle: string;
  teamName?: string;
  ownerName: string;
  newValue: string | number;
  target: string | number;
  status: string;
  when: string;
}

export interface RecentCheckinsCardProps {
  workspaceId: string;
  checkins: RecentCheckinRow[];
  onUpdateKr?: () => void;
  className?: string;
  frame?: CardFrame;
}

const STATUS_STAMP: Record<string, { stamp: string; label: string }> = {
  on_track: { stamp: "stamp-steady", label: "ON TRACK" },
  at_risk: { stamp: "stamp-caution", label: "AT RISK" },
  behind: { stamp: "stamp-drift", label: "BEHIND" },
  overdue: { stamp: "stamp-drift", label: "OVERDUE" },
  achieved: { stamp: "stamp-steady", label: "ACHIEVED" },
  not_started: { stamp: "stamp-quiet", label: "NOT STARTED" },
};

function getStatusStamp(status: string) {
  return STATUS_STAMP[status.toLowerCase()] ?? { stamp: "stamp-quiet", label: status.toUpperCase() };
}

// One grid for the header and every row, so the columns line up.
// The KR title column has a 220px floor so it never starves next to the
// five fixed columns (it got 68px at 393 and 127px at 1360 with minmax(0,1fr)).
const GRID = "grid grid-cols-[minmax(220px,1fr)_80px_110px_130px_90px_70px] gap-3 items-center";

export function RecentCheckinsCard({
  workspaceId,
  checkins,
  onUpdateKr,
  className,
  frame = "card",
}: RecentCheckinsCardProps) {
  const [isExporting, setIsExporting] = useState(false);

  const handleExportCsv = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/dashboard/kr-checkins.csv`,
        { credentials: "include" },
      );
      if (!res.ok) {
        toast.error("Couldn't download CSV. Try again.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kr-checkins-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Couldn't download CSV. Try again.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <section
      data-testid="recent-checkins-card"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="recent-checkins-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="recent-checkins-title">Recent KR check-ins</h2>
        {checkins.length > 0 && (
          <div className="actions">
            <button
              type="button"
              data-testid="recent-checkins-export-csv"
              className="btn btn-line btn-sm"
              onClick={handleExportCsv}
              disabled={isExporting}
              aria-busy={isExporting}
              aria-label="Export check-ins as CSV"
            >
              {isExporting ? "Exporting..." : "Export CSV"}
            </button>
          </div>
        )}
      </div>

      {checkins.length === 0 ? (
        <p
          data-testid="recent-checkins-empty"
          className="caption flex flex-col items-center gap-3 px-4 py-6 text-center"
        >
          <span>No check-ins this week. Update a KR to start tracking momentum.</span>
          {onUpdateKr && (
            <button
              type="button"
              data-testid="recent-checkins-update-kr"
              className="btn btn-line btn-sm"
              onClick={onUpdateKr}
            >
              Update a KR
            </button>
          )}
        </p>
      ) : (
        <div className="tbl">
          <div className="min-w-[760px]">
            <div data-testid="recent-checkins-header-row" className={cn("th border-b-0 whitespace-nowrap", GRID)}>
              <span>KEY RESULT</span>
              <span>TEAM</span>
              <span>OWNER</span>
              <span>VALUE / TARGET</span>
              <span>STATUS</span>
              <span className="text-right">WHEN</span>
            </div>
            {checkins.map((c) => {
              const s = getStatusStamp(c.status);
              return (
                <div
                  key={c.id}
                  data-testid="recent-checkin-row"
                  className={cn("row", GRID)}
                >
                  <span className="min-w-0 line-clamp-2 text-(length:--step--1) font-medium text-(--ink-1)">
                    {c.krTitle}
                  </span>
                  <span className="eyebrow truncate">{c.teamName ? c.teamName.toUpperCase() : ""}</span>
                  <span className="truncate text-(length:--step--1) text-(--ink-2)">{c.ownerName}</span>
                  <span className="mono truncate text-(length:--step--1) text-(--ink-2)">
                    {c.newValue} <span className="text-(--ink-3)">/ {c.target}</span>
                  </span>
                  <span data-testid="recent-checkin-status" className={`stamp ${s.stamp}`}>
                    {s.label}
                  </span>
                  <span className="caption mono whitespace-nowrap text-right text-(length:--step--1)">{c.when}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
