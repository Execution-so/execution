export const SURFACE_SLUGS = ["plans", "initiatives", "roadmap", "drift"] as const;
export type SurfaceSlug = (typeof SURFACE_SLUGS)[number];

type RoutePattern =
  | { kind: "exact"; path: string }
  | { kind: "prefix-id"; basePath: string } // matches `/<basePath>` AND `/<basePath>/:id`
  | { kind: "detail-id"; basePath: string }; // matches `/<basePath>/:id` only

export type SurfaceConfig = {
  slug: SurfaceSlug;
  routePatterns: RoutePattern[];
  anchor: string;
  placement: "below" | "above" | "right" | "above-left";
  title: string;
  body: string;
  learnMoreHref?: string;
};

export const SURFACE_CONFIGS: ReadonlyArray<SurfaceConfig> = [
  {
    slug: "plans",
    routePatterns: [{ kind: "prefix-id", basePath: "/plans" }],
    anchor: "plans-header",
    placement: "below",
    title: "Your strategy lives here.",
    body: "Edit any objective or KR - every change ripples through to the dashboard.",
  },
  {
    slug: "initiatives",
    routePatterns: [{ kind: "prefix-id", basePath: "/initiatives" }],
    anchor: "initiatives-header",
    placement: "below",
    title: "This is the work that moves your KRs.",
    body: "Drag any row to reschedule. Right-click for actions.",
  },
  {
    slug: "roadmap",
    // The tips point at bars, which only a saved roadmap has; /roadmap is the list.
    routePatterns: [{ kind: "detail-id", basePath: "/roadmap" }],
    anchor: "roadmap-header",
    placement: "below",
    title: "Your KRs over time.",
    body: "Drag the bars to schedule. Hold the right edge to resize. Arrows show dependencies.",
  },
  {
    slug: "drift",
    routePatterns: [{ kind: "exact", path: "/drift-radar" }],
    anchor: "drift-header",
    placement: "below",
    title: "Where execution is slipping.",
    body: "I flag KRs without check-ins, blocked initiatives, and stale integrations.",
    learnMoreHref: "/drift-radar/guide",
  },
];
