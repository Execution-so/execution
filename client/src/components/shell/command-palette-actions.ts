/**
 * Static action catalog for the ⌘K command palette.
 *
 * Both arrays are exported as typed `NavAction[]` / `PaceAction[]` so the
 * palette + tests + future integrations can consume them as plain data
 * without `as const` ergonomics.
 */
import {
  Gauge,
  Compass,
  ListTree,
  Kanban,
  Target,
  ListChecks,
  MessageSquareMore,
  Sparkles,
  FileText,
  GitBranch,
  Milestone,
  ExternalLink,
  Settings as SettingsIcon,
  Bell,
  type LucideIcon,
} from "lucide-react";
import { editionNav } from "@/edition";

export interface NavAction {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
}

/**
 * Mirrors the AppLayout sidebar order, plus Settings (which lives under the
 * user menu, not the sidebar). Excludes /system-admin (gated to system
 * admins) and /pace/insights (handled by the PACE group below). A paid page
 * shows only when the edition puts it in the sidebar.
 */
const PAID_HREFS = ["/drift-radar", "/strategy-rooms", "/documents", "/strategy-graph"];
export const NAV_ACTIONS: NavAction[] = ([
  { id: "nav:momentum", label: "Momentum", href: "/dashboard", icon: Gauge },
  { id: "nav:drift", label: "Drift Radar", href: "/drift-radar", icon: Compass },
  { id: "nav:plans", label: "Plans", href: "/plans", icon: ListTree },
  { id: "nav:roadmap", label: "Roadmap", href: "/roadmap", icon: Kanban },
  { id: "nav:initiatives", label: "Initiatives", href: "/initiatives", icon: Target },
  { id: "nav:tasks", label: "Tasks", href: "/tasks", icon: ListChecks },
  { id: "nav:rooms", label: "Strategy Rooms", href: "/strategy-rooms", icon: MessageSquareMore },
  { id: "nav:pace", label: "Pace", href: "/pace", icon: Sparkles },
  { id: "nav:documents", label: "Documents", href: "/documents", icon: FileText },
  { id: "nav:graph", label: "Strategy Graph", href: "/strategy-graph", icon: GitBranch },
  { id: "nav:commits", label: "Pull Requests", href: "/commit-mappings", icon: Milestone },
  { id: "nav:integrations", label: "Integrations", href: "/integrations", icon: ExternalLink },
  { id: "nav:settings", label: "Settings", href: "/settings", icon: SettingsIcon },
] satisfies NavAction[]).filter((a) => !PAID_HREFS.includes(a.href) || editionNav.some((n) => n.href === a.href));

/** The pages a workspace's plan includes: one it lacks is left out, as in the sidebar. */
export function navActionsFor(features: Record<string, boolean> | undefined): NavAction[] {
  return NAV_ACTIONS.filter((action) => {
    const feature = editionNav.find((item) => item.href === action.href)?.feature;
    return !feature || features?.[feature] !== false;
  });
}

export interface PaceAction {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Omit for actions that don't navigate (e.g. open chat widget in place). */
  href?: string;
}

export const PACE_ACTIONS: PaceAction[] = [
  { id: "pace:chat", label: "Open Pace chat", icon: Sparkles },
  { id: "pace:insights", label: "View insights feed", icon: Bell, href: "/pace/insights" },
];
