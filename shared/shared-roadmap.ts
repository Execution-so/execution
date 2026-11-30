// The public read of a shared roadmap: what an outsider with the link sees.
// Every field here is sent to someone with no sign in, so it holds no
// database id, no person and no private initiative field.
import type { RoadmapConfig, RoadmapGroupBy } from "./roadmaps";

export const SHARED_ROADMAP_PATH = "/shared-roadmap";

export type PublicRoadmapInitiative = {
  /** Per response ("i0", "i1", ...), for React keys and arrows. Never a database id. */
  key: string;
  title: string;
  status: string;
  startDate: string;
  endDate: string;
  /** Index into `teams`, null with no known team. */
  team: number | null;
  /** Null when the card hides progress. */
  progress: number | null;
  keyResultTitle: string;
};

/** `paletteIndex` is the team's place in the full team list, so the page's colour fallback matches the app's. */
export type PublicRoadmapTeam = { name: string; color: string | null; paletteIndex: number };

/** A row as the app draws it; `team` is set on team rows for the swatch. */
export type PublicRoadmapRow = { title: string; qualifier: string | null; team: number | null; initiatives: PublicRoadmapInitiative[] };

export type PublicRoadmap =
  | ({ status: "ok"; workspaceName: string | null; name: string; colorBy: RoadmapConfig["colorBy"]; teams: PublicRoadmapTeam[] } & (
      | {
          viewType: "timeline";
          groupBy: Exclude<RoadmapGroupBy, "owner">;
          zoom: RoadmapConfig["zoom"];
          rows: PublicRoadmapRow[];
          dependencies: { from: string; to: string }[];
        }
      | { viewType: "kanban" | "now_next_later"; statuses: RoadmapConfig["filters"]["statuses"]; cards: PublicRoadmapInitiative[] }
    ))
  | { status: "unavailable"; workspaceName: string | null; name: string };
