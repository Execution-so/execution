import { tokens } from "@/lib/design-tokens";

// --- Type / status maps --------------------------------------------------

// Maps backend enum to user-facing label (matches CLAUDE.md mapping table).
export const STATUS_LABELS: Record<string, string> = {
  not_started: "Planned",
  in_progress: "Active",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const KR_STATUS_LABELS: Record<string, string> = {
  not_started: "Not Started",
  on_track: "On Track",
  at_risk: "At Risk",
  behind: "Behind",
  achieved: "Achieved",
};

// Bar visual palette per status (spec 6.8, G8): on-track/stalling/active/
// planned/blocked, mapped from the backend enum onto the kit's five status
// tokens - success (completed reads as "on track"), warning (cancelled reads
// as "stalling"), accent (in_progress = active), fg[4] (not_started =
// planned), and blocked as a dashed hazard pattern off tokens.status.error
// (referenced, never the literal hex - the app colour guard fails on literal
// hexes outside design-tokens.ts). Inline-style only - Tailwind classes do
// not give us the gradient + border combo with token values.
export type BarPalette = {
  bg: string;
  border: string;
  fg: string;
  shadow: string;
  /** Color for the leading-edge status indicator strip + dot. */
  rail: string;
};

// Stable palette refs - keyed lookup means barPaletteFor returns the same object
// reference for the same status across renders, which lets React.memo on consumers
// (RoadmapInitiativeBar) actually skip re-renders.
const PALETTES: Record<string, BarPalette> = {
  in_progress: {
    bg: tokens.accent.violet,
    border: tokens.accent.violet,
    fg: tokens.bg.canvas,
    shadow: "none",
    rail: tokens.accent.violet,
  },
  blocked: {
    bg: `repeating-linear-gradient(90deg, ${tokens.status.error} 0 6px, transparent 6px 10px)`,
    border: tokens.status.error,
    fg: tokens.fg[1],
    shadow: "none",
    rail: tokens.status.error,
  },
  completed: {
    bg: tokens.status.success,
    border: tokens.status.success,
    fg: tokens.bg.canvas,
    shadow: "none",
    rail: tokens.status.success,
  },
  cancelled: {
    bg: tokens.status.warning,
    border: tokens.status.warning,
    fg: tokens.bg.canvas,
    shadow: "none",
    rail: tokens.status.warning,
  },
  not_started: {
    bg: tokens.fg[4],
    border: tokens.fg[4],
    fg: tokens.bg.canvas,
    shadow: "none",
    rail: tokens.fg[4],
  },
};

export function barPaletteFor(status: string): BarPalette {
  return PALETTES[status] ?? PALETTES.not_started;
}

// KR row status pill tone.
export function krPillTone(status: string): "violet" | "red" | "amber" | "green" | "neutral" {
  switch (status) {
    case "achieved":
    case "on_track":
      return "green";
    case "at_risk":
      return "amber";
    case "behind":
      return "red";
    case "not_started":
      return "neutral";
    default:
      return "violet";
  }
}

export function getInitials(name: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0][0]?.toUpperCase() ?? "?";
}

