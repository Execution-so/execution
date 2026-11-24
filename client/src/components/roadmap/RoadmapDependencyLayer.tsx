import { useState } from "react";
import { X } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import {
  useInitiativeDependencies,
  useDeleteInitiativeDependency,
  type InitiativeDependency,
} from "@/hooks/use-initiative-dependencies";
import { useUserPreferences } from "@/hooks/use-user-preferences";
import { LEFT_WIDTH_DESKTOP } from "@/components/roadmap/timeline-math";

// ---------------------------------------------------------------------------
// Layout constants - must match the rendered heights in RoadmapKRLane +
// RoadmapInitiativeBar. KR header: padding 10+10 + ~38px content ≈ 60px.
// Initiative row: minHeight 60px.
// Bar vertical center within row: bar top offset 11 + half bar height 12 = 23px.
// LEFT_WIDTH_DESKTOP (320px) imported from timeline-math - canonical source.
// ---------------------------------------------------------------------------
const KR_LANE_HEADER_HEIGHT = 60;
const INITIATIVE_ROW_HEIGHT = 60;
// Bar vertical center within row: top:11 + height:24/2 = 23
const BAR_VERTICAL_CENTER_PX = 23;

// Cubic-Bezier control-point horizontal offset (capped at 80px).
const MAX_CTRL_OFFSET = 80;

// Violation banner threshold: when >= this many violations, a summary banner
// overlays the arrows (every arrow still draws - see backlog line 1279).
const BANNER_THRESHOLD = 6;

// Marker IDs embedded in <defs>.
const MARKER_HEALTHY = "dep-arrow-healthy";
const MARKER_VIOLATED = "dep-arrow-violated";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Pixel-space bounding box for a single initiative bar within the timeline.
 * `top` is relative to the timeline-area container.
 */
export interface InitiativePosition {
  /** Pixel offset from left of the timeline area (excluding left panel). */
  leftPx: number;
  /** Bar width in pixels. */
  widthPx: number;
  /** Pixel offset from top of the timeline body container. */
  topPx: number;
}

export interface InitiativeDates {
  startDate: string;
  endDate: string;
}

interface RoadmapDependencyLayerProps {
  workspaceId: string;
  /** Height of the SVG canvas in pixels (should match timeline body height). */
  height: number;
  /** Width of the SVG canvas - should match timeline area total width. */
  width: number;
  /**
   * Maps every dated initiative to its pixel position in the timeline area.
   * Built by Roadmap.tsx from swim-lane data + column math.
   */
  initiativePositions: Map<string, InitiativePosition>;
  /** Maps initiative ID → { startDate, endDate } for FS-violation detection. */
  initiativeDates: Map<string, InitiativeDates>;
  /** Maps initiative ID → KR ID it belongs to - used for collapsed-lane hiding. */
  initiativeKrMap: Map<string, string>;
  /** Set of KR IDs whose swim-lanes are currently collapsed. */
  collapsedLanes: Set<string>;
  /** Currently hovered initiative ID - deps involving this are always shown. */
  hoveredInitiativeId: string | null;
  /** Currently focused initiative ID (keyboard). */
  focusedInitiativeId: string | null;
  /** Called when the user confirms deletion of a dep via the × button. */
  onDeleteDep: (dep: InitiativeDependency) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Compute tail (right edge of FROM bar) and head (left edge of TO bar) pixel coords.
 * leftPx values are column-relative (0 = start of gantt columns). Adding LEFT_WIDTH_DESKTOP
 * converts them to container-relative positions (0 = left edge of the full timeline area),
 * matching the coordinate space expected by the SVG overlay. */
function computeEndpoints(
  fromPos: InitiativePosition,
  toPos: InitiativePosition,
): { tailX: number; tailY: number; headX: number; headY: number } {
  const tailX = fromPos.leftPx + fromPos.widthPx + LEFT_WIDTH_DESKTOP;
  const tailY = fromPos.topPx + BAR_VERTICAL_CENTER_PX;
  const headX = toPos.leftPx + LEFT_WIDTH_DESKTOP;
  const headY = toPos.topPx + BAR_VERTICAL_CENTER_PX;
  return { tailX, tailY, headX, headY };
}

/** Build SVG cubic-Bezier path string from tail to head. */
function buildPath(tailX: number, tailY: number, headX: number, headY: number): string {
  const ctrlOffset = Math.min(MAX_CTRL_OFFSET, 0.4 * Math.abs(headX - tailX));
  return `M ${tailX} ${tailY} C ${tailX + ctrlOffset} ${tailY}, ${headX - ctrlOffset} ${headY}, ${headX} ${headY}`;
}

/** Midpoint of a cubic Bezier at t=0.5. */
function bezierMidpoint(
  tailX: number,
  tailY: number,
  headX: number,
  headY: number,
): { mx: number; my: number } {
  const ctrlOffset = Math.min(MAX_CTRL_OFFSET, 0.4 * Math.abs(headX - tailX));
  // de Casteljau at t=0.5
  const p1x = tailX, p1y = tailY;
  const p2x = tailX + ctrlOffset, p2y = tailY;
  const p3x = headX - ctrlOffset, p3y = headY;
  const p4x = headX, p4y = headY;

  const mx =
    (1 / 8) * p1x + (3 / 8) * p2x + (3 / 8) * p3x + (1 / 8) * p4x;
  const my =
    (1 / 8) * p1y + (3 / 8) * p2y + (3 / 8) * p3y + (1 / 8) * p4y;
  return { mx, my };
}

/** FS-violation: blocked initiative starts before blocker ends. */
function isViolated(
  dep: InitiativeDependency,
  initiativeDates: Map<string, InitiativeDates>,
): boolean {
  const fromDates = initiativeDates.get(dep.fromInitiativeId);
  const toDates = initiativeDates.get(dep.toInitiativeId);
  if (!fromDates || !toDates) return false;
  return new Date(toDates.startDate) < new Date(fromDates.endDate);
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function RoadmapDependencyLayer({
  workspaceId,
  height,
  width,
  initiativePositions,
  initiativeDates,
  initiativeKrMap,
  collapsedLanes,
  hoveredInitiativeId,
  focusedInitiativeId,
  onDeleteDep,
}: RoadmapDependencyLayerProps) {
  const { data: deps = [] } = useInitiativeDependencies(workspaceId);
  const { data: prefs } = useUserPreferences();
  const showAll = prefs?.showAllRoadmapDependencies ?? false;

  const [hoveredDepId, setHoveredDepId] = useState<string | null>(null);

  // Focus set for quick membership lookup.
  const activeInitiativeIds = new Set<string>(
    [hoveredInitiativeId, focusedInitiativeId].filter(Boolean) as string[],
  );

  // Determine which deps are renderable (both endpoints have positions).
  const renderableDeps = deps.filter((dep) => {
    const fromPos = initiativePositions.get(dep.fromInitiativeId);
    const toPos = initiativePositions.get(dep.toInitiativeId);
    return fromPos && toPos;
  });

  // FS-violation count for banner logic.
  const violationCount = renderableDeps.filter((dep) =>
    isViolated(dep, initiativeDates),
  ).length;

  const showBanner = violationCount >= BANNER_THRESHOLD;

  // Filter by "show all" vs hover/focus mode, and by collapsed lanes.
  const visibleDeps = renderableDeps.filter((dep) => {
    // Check lane collapse.
    const fromKr = initiativeKrMap.get(dep.fromInitiativeId);
    const toKr = initiativeKrMap.get(dep.toInitiativeId);
    const fromCollapsed = fromKr ? collapsedLanes.has(fromKr) : false;
    const toCollapsed = toKr ? collapsedLanes.has(toKr) : false;

    if (!showAll && (fromCollapsed || toCollapsed)) return false;

    // In "show all" mode → show everything. Otherwise only hover/focus.
    if (showAll) return true;

    const involves =
      activeInitiativeIds.has(dep.fromInitiativeId) ||
      activeInitiativeIds.has(dep.toInitiativeId);
    return involves;
  });

  // ----- ARROW LAYER (every dep always draws; the banner overlays as a
  // summary on top when the violation threshold is hit - see backlog line 1279) --------
  return (
    <svg
      role="img"
      aria-label={
        showBanner
          ? `Initiative dependency arrows. ${violationCount} dependency violations detected.`
          : "Initiative dependency arrows"
      }
      data-testid="roadmap-dep-layer"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width,
        height,
        pointerEvents: "none",
        zIndex: 8,
        overflow: "visible",
      }}
    >
      <defs>
        {/* Healthy arrow marker - neutral rule (spec 6.8: arrows are tokens.border.strong) */}
        <marker
          id={MARKER_HEALTHY}
          markerWidth={8}
          markerHeight={8}
          refX={7}
          refY={3}
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path
            d="M 0 0 L 7 3 L 0 6 Z"
            fill={tokens.border.strong}
            opacity={0.9}
          />
        </marker>

        {/* Violated arrow marker - blocked (spec 6.8: tokens.status.error) */}
        <marker
          id={MARKER_VIOLATED}
          markerWidth={8}
          markerHeight={8}
          refX={7}
          refY={3}
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path d="M 0 0 L 7 3 L 0 6 Z" fill={tokens.status.error} opacity={0.85} />
        </marker>
      </defs>

      {visibleDeps.map((dep) => {
        const fromPos = initiativePositions.get(dep.fromInitiativeId);
        const toPos = initiativePositions.get(dep.toInitiativeId);
        if (!fromPos || !toPos) return null;

        const violated = isViolated(dep, initiativeDates);
        const isHovered = hoveredDepId === dep.id;
        const { tailX, tailY, headX, headY } = computeEndpoints(fromPos, toPos);
        const pathD = buildPath(tailX, tailY, headX, headY);
        const { mx, my } = bezierMidpoint(tailX, tailY, headX, headY);

        const strokeColor = violated ? tokens.status.error : tokens.border.strong;
        // border.strong is a pale, neutral rule - needs to be closer to opaque than the
        // old violet-tinted arrow did to stay legible against the paper background.
        const strokeOpacity = violated ? 0.85 : 0.9;
        const strokeWidth = isHovered ? 2 : 1.5;
        const markerEnd = violated
          ? `url(#${MARKER_VIOLATED})`
          : `url(#${MARKER_HEALTHY})`;

        const ariaLabel = violated
          ? `Violated dependency: blocker must finish before this initiative starts`
          : `Dependency arrow`;

        return (
          <g key={dep.id}>
            {/* Wider invisible hit target so "stroke" picking works reliably */}
            <path
              d={pathD}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              style={{ pointerEvents: "stroke", cursor: "pointer" }}
              onPointerEnter={() => setHoveredDepId(dep.id)}
              onPointerLeave={() => setHoveredDepId(null)}
            />

            {/* Visible arrow.
                role="img" makes aria-label a valid attribute on the <path>
                (paths have no default ARIA role, so aria-label was technically
                disallowed → axe flagged it). The per-arrow label is announced
                separately from the SVG canvas's "Initiative dependency arrows"
                so users learn which arrows are violated vs healthy. */}
            <path
              role="img"
              aria-label={ariaLabel}
              d={pathD}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              strokeOpacity={strokeOpacity}
              strokeDasharray={violated ? "4 3" : undefined}
              markerEnd={markerEnd}
              style={{ pointerEvents: "none" }}
            />

            {/* × delete button at midpoint - only visible on hover.
                role="button" + tabIndex makes the SVG group keyboard-focusable
                so screen-reader / keyboard-only users can delete a dependency.
                Without this, only mouse users could click the X. */}
            {isHovered && (
              <g
                role="button"
                tabIndex={0}
                style={{ pointerEvents: "all", cursor: "pointer", outline: "none" }}
                onPointerEnter={() => setHoveredDepId(dep.id)}
                onPointerLeave={() => setHoveredDepId(null)}
                onClick={() => onDeleteDep(dep)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onDeleteDep(dep);
                  }
                }}
                aria-label="Delete dependency"
              >
                <circle
                  cx={mx}
                  cy={my}
                  r={9}
                  fill={tokens.bg.elevated}
                  stroke={violated ? tokens.status.error : tokens.border.strong}
                  strokeWidth={1}
                />
                {/* X icon manually drawn - 5px arms */}
                <line x1={mx - 3} y1={my - 3} x2={mx + 3} y2={my + 3}
                  stroke={violated ? tokens.status.error : tokens.fg[2]}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                />
                <line x1={mx + 3} y1={my - 3} x2={mx - 3} y2={my + 3}
                  stroke={violated ? tokens.status.error : tokens.fg[2]}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                />
              </g>
            )}
          </g>
        );
      })}

      {/* Violation summary banner - overlays on top of the arrows instead of
          replacing them (backlog line 1279: healthy deps used to vanish along with the
          violating ones once the threshold was hit). */}
      {showBanner && (
        <foreignObject x={LEFT_WIDTH_DESKTOP + 16} y={8} width={Math.max(0, width - LEFT_WIDTH_DESKTOP - 32)} height={36}>
          <div
            style={{
              background: tokens.status.tonalBg.red,
              border: `1px solid ${tokens.status.tonalBorder.red}`,
              borderRadius: 8,
              padding: "7px 14px",
              font: '500 11px/1.3 Inter, system-ui, sans-serif',
              color: tokens.status.tonalFg.red,
              display: "flex",
              alignItems: "center",
              gap: 8,
              pointerEvents: "none",
            }}
          >
            <span style={{ fontSize: 14 }}>⚠</span>
            <span>
              <strong>{violationCount} dependency violations</strong> - finish-to-start constraints
              violated. Review the Dependencies section in each initiative to resolve.
            </span>
          </div>
        </foreignObject>
      )}
    </svg>
  );
}
