import { tokens } from "@/lib/design-tokens";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatMarkerDate, formatTooltipDate, LEFT_WIDTH_DESKTOP } from "@/components/roadmap/timeline-math";
import type { PlanMarker } from "@/components/roadmap/timeline-math";

interface RoadmapPlanMarkersProps {
  planMarkers: PlanMarker[];
  totalColumnsWidth: number;
  setLocation: (path: string) => void;
}

export function RoadmapPlanMarkers({
  planMarkers,
  totalColumnsWidth,
  setLocation,
}: RoadmapPlanMarkersProps) {
  const target = (id:string) => id.startsWith("milestone-")?"/roadmap/planning":`/plans/${id}`;
  if (planMarkers.length === 0) return null;

  return (
    <div
      className="flex"
      style={{ borderBottom: `1px solid ${tokens.border.subtle}` }}
    >
      <div
        className="shrink-0 sticky left-0 z-20"
        style={{ width: `${LEFT_WIDTH_DESKTOP}px`, background: tokens.bg.subtle }}
      />
      <div className="relative" style={{ width: `${totalColumnsWidth}px`, height: 36 }}>
        {planMarkers.map((marker) =>
          marker.plans.length === 1 ? (
            <Tooltip key={marker.date}>
              <TooltipTrigger asChild>
                <div
                  role="button"
                  aria-label={marker.plans[0].name + " · " + formatTooltipDate(marker.date)}
                  tabIndex={0}
                  onClick={() => setLocation(target(marker.plans[0].id))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setLocation(target(marker.plans[0].id));
                    }
                  }}
                  className="absolute top-0 h-full flex flex-col items-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                  style={{ left: `${marker.leftPx}px`, transform: "translateX(-50%)" }}
                >
                  <div className="relative" style={{ marginTop: 6 }}>
                    <div
                      style={{
                        width: 12,
                        height: 12,
                        background: tokens.fg[1],
                        border: `1px solid ${tokens.fg[1]}`,
                        transform: "rotate(45deg)",
                        boxShadow: `0 0 8px ${tokens.fg[1]}`,
                      }}
                    />
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      font: '500 10px/1 var(--mono)',
                      color: tokens.fg[1],
                      whiteSpace: "nowrap",
                    }}
                  >
                    {formatMarkerDate(marker.date)}
                  </div>
                </div>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                <div className="font-medium">{marker.plans[0].name}</div>
                <div className="text-muted-foreground">{marker.plans[0].id.startsWith("milestone-")?"Milestone":"ends"} {formatTooltipDate(marker.date)}</div>
              </TooltipContent>
            </Tooltip>
          ) : (
            <Popover key={marker.date}>
              <PopoverTrigger asChild>
                <div
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      (e.currentTarget as HTMLElement).click();
                    }
                  }}
                  className="absolute top-0 h-full flex flex-col items-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                  style={{ left: `${marker.leftPx}px`, transform: "translateX(-50%)" }}
                >
                  <div className="relative" style={{ marginTop: 6 }}>
                    <div
                      style={{
                        width: 12,
                        height: 12,
                        background: tokens.fg[1],
                        border: `1px solid ${tokens.fg[1]}`,
                        transform: "rotate(45deg)",
                        boxShadow: `0 0 8px ${tokens.fg[1]}`,
                      }}
                    />
                    <span
                      className="absolute"
                      style={{
                        top: -4,
                        right: -8,
                        fontSize: 9,
                        background: tokens.fg[1],
                        color: tokens.bg.canvas,
                        borderRadius: 999,
                        padding: "0 4px",
                        lineHeight: "12px",
                      }}
                    >
                      +{marker.plans.length - 1}
                    </span>
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      font: '500 10px/1 var(--mono)',
                      color: tokens.fg[1],
                      whiteSpace: "nowrap",
                    }}
                  >
                    {marker.plans.length} {marker.plans.some(p=>p.id.startsWith("milestone-"))?"markers":"plans"} · {formatMarkerDate(marker.date)}
                  </div>
                </div>
              </PopoverTrigger>
              <PopoverContent side="bottom" className="w-64 p-2" style={{ background: tokens.bg.surface, borderColor: tokens.border.default }}>
                <div
                  style={{
                    font: '600 10px/1 var(--mono)',
                    color: tokens.fg[4],
                    letterSpacing: "0.1em",
                    textTransform: "uppercase",
                    padding: "4px 8px",
                  }}
                >
                  {marker.plans.some(p=>p.id.startsWith("milestone-"))?"Markers on":"Plans ending"} {formatTooltipDate(marker.date)}
                </div>
                {marker.plans.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setLocation(target(p.id))}
                    className="w-full text-left px-2 py-1.5 rounded text-sm text-foreground hover:bg-muted"
                  >
                    {p.name}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          ),
        )}
      </div>
    </div>
  );
}
