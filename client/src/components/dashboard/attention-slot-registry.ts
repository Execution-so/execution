import {
  AlertTriangle,
  Bot,
  FileCheck2,
  Sparkles,
  AlarmClock,
  TrendingDown,
  Flag,
  TrendingUp,
  CheckCircle,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { tokens } from "@/lib/design-tokens";

export type SlotSeverity = "none" | "info" | "warn" | "critical";

export interface SlotData {
  count: number;
  topItem: unknown | null;
}

export interface AttentionSlotDefinition {
  key: string;
  label: string;
  icon: LucideIcon;
  fetchPath: (workspaceId: string) => string;  // appended to /api, endpoint returns {success,data:{items,count}}
  routeOnSeeAll: string;
  renderPreview: (topItem: unknown | null) => ReactNode;
  computeSeverity: (data: SlotData) => SlotSeverity;
  /** Optional: path (appended to /api) returning {success,data:{series:number[]}} */
  sparkPath?: (workspaceId: string) => string;
  /** Optional: CSS color for the sparkline stroke + gradient base */
  sparkColor?: string;
  /** Workspace feature the slot reads from; the slot is offered only when it is on. */
  feature?: string;
}

export const ATTENTION_SLOT_REGISTRY: Record<string, AttentionSlotDefinition> = {
  drift: {
    key: "drift",
    label: "Drift findings",
    icon: AlertTriangle,
    feature: "driftRadarBasic",
    fetchPath: (wsId) => `/workspaces/${wsId}/drift-radar/findings?limit=1`,
    routeOnSeeAll: "/drift-radar",
    renderPreview: (item: any) => item?.initiativeTitle ?? item?.title ?? "-",
    computeSeverity: ({ count, topItem }) => {
      const sev = (topItem as any)?.severity;
      if (sev === "high") return "critical";
      if (sev === "medium") return "warn";
      if (count > 0) return "info";
      return "none";
    },
  },
  agent_actions: {
    key: "agent_actions",
    label: "Agent actions",
    icon: Bot,
    feature: "agentActions",
    fetchPath: (wsId) => `/workspaces/${wsId}/agent-actions?status=proposed&limit=1`,
    routeOnSeeAll: "/integrations?tab=agent-actions",
    renderPreview: (item: any) => item?.actionType ?? "-",
    computeSeverity: ({ count }) => (count === 0 ? "none" : count >= 3 ? "warn" : "info"),
  },
  decisions: {
    key: "decisions",
    label: "Recent decisions",
    icon: FileCheck2,
    feature: "strategyRooms",
    fetchPath: (wsId) => `/workspaces/${wsId}/decisions?limit=1&orderBy=createdAt:desc`,
    routeOnSeeAll: "/strategy-rooms",
    renderPreview: (item: any) => item?.title ?? "-",
    computeSeverity: ({ count }) => (count === 0 ? "none" : "info"),
  },
  pace_insights: {
    key: "pace_insights",
    label: "Pace insights",
    icon: Sparkles,
    fetchPath: (wsId) => `/workspaces/${wsId}/dashboard/pace-insights?limit=1`,
    routeOnSeeAll: "/pace",
    renderPreview: (item: any) => item?.title ?? item?.summary ?? "-",
    computeSeverity: ({ count, topItem }) => {
      const sev = (topItem as any)?.severity;
      if (sev === "high") return "warn";
      if (count > 0) return "info";
      return "none";
    },
  },
  overdue_checkins: {
    key: "overdue_checkins",
    label: "Overdue check-ins",
    icon: AlarmClock,
    fetchPath: (wsId) => `/workspaces/${wsId}/key-results?overdue=true&limit=1`,
    routeOnSeeAll: "/plans",
    renderPreview: (item: any) => item?.title ?? "-",
    computeSeverity: ({ count }) => (count === 0 ? "none" : count >= 5 ? "critical" : "warn"),
  },
  at_risk_krs: {
    key: "at_risk_krs",
    label: "At-risk KRs",
    icon: TrendingDown,
    fetchPath: (wsId) => `/workspaces/${wsId}/key-results?status=at_risk&limit=1`,
    routeOnSeeAll: "/plans",
    renderPreview: (item: any) => item?.title ?? "-",
    computeSeverity: ({ count }) => (count === 0 ? "none" : count >= 3 ? "critical" : "warn"),
  },
  // ── Dashboard v3 slots (Task 21) ─────────────────────────────────────
  // These four were added for the dashboard v3 surfaces. They reuse the
  // same registry/`useAttentionSlot` pipeline so the slot picker shows
  // them automatically - no parallel `<StatTile>` primitive needed.
  //
  // Data wiring notes - all four slots have dedicated dashboard endpoints
  // shipped in commit C-quick (this batch). See server/routes/workspaces.ts
  // for the route implementations and storage helpers.
  drift_score: {
    key: "drift_score",
    label: "Drift score",
    icon: AlertTriangle,
    // /dashboard/drift-score returns {items:[topFinding], count: avgScore 0-100}
    // the slot tile displays count, so we get the composite score as the
    // big number and the top finding's title in the preview.
    feature: "driftRadarBasic",
    fetchPath: (wsId) => `/workspaces/${wsId}/dashboard/drift-score`,
    routeOnSeeAll: "/drift-radar",
    renderPreview: (item: any) =>
      item?.claim ?? item?.initiativeTitle ?? item?.title ?? "-",
    // The "count" here is the avg drift score (0-100). Threshold parity with
    // DriftSignalsCard's severityFor() helper: >=70 critical, >=40 warn, >0 info.
    computeSeverity: ({ count }) => {
      if (count >= 70) return "critical";
      if (count >= 40) return "warn";
      if (count > 0) return "info";
      return "none";
    },
    sparkPath: (wsId) => `/workspaces/${wsId}/dashboard/metric-sparkline?metric=drift_score&days=14`,
    sparkColor: tokens.status.errorLight,
  },
  velocity_blockers: {
    key: "velocity_blockers",
    label: "Velocity blockers",
    icon: Flag,
    // /dashboard/overdue-initiatives now returns the envelope (reshaped in
    // the same C-quick batch). See use-api.ts for the legacy hook update.
    fetchPath: (wsId) => `/workspaces/${wsId}/dashboard/overdue-initiatives?limit=1`,
    routeOnSeeAll: "/initiatives?status=blocked",
    renderPreview: (item: any) => item?.title ?? "-",
    computeSeverity: ({ count }) =>
      count === 0 ? "none" : count >= 3 ? "critical" : "warn",
    sparkPath: (wsId) => `/workspaces/${wsId}/dashboard/metric-sparkline?metric=velocity_blockers&days=14`,
    sparkColor: tokens.status.warningLight,
  },
  on_track_krs: {
    key: "on_track_krs",
    label: "On-track KRs",
    icon: TrendingUp,
    // /key-results now supports ?status=on_track (extended in C-quick).
    // Branches on the KR status union - achieved KRs count as on-track too.
    fetchPath: (wsId) => `/workspaces/${wsId}/key-results?status=on_track&limit=1`,
    routeOnSeeAll: "/plans",
    renderPreview: (item: any) => item?.title ?? "-",
    // Positive signal - never escalates past info.
    computeSeverity: ({ count }) => (count === 0 ? "none" : "info"),
    sparkPath: (wsId) => `/workspaces/${wsId}/dashboard/metric-sparkline?metric=on_track_krs&days=14`,
    sparkColor: tokens.status.successLight,
  },
  shipped_this_week: {
    key: "shipped_this_week",
    label: "Shipped this week",
    icon: CheckCircle,
    // /dashboard/shipped-this-week returns initiatives with status='completed'
    // AND updatedAt within 7d, envelope-shaped.
    fetchPath: (wsId) => `/workspaces/${wsId}/dashboard/shipped-this-week`,
    routeOnSeeAll: "/initiatives?status=completed",
    renderPreview: (item: any) => item?.title ?? "-",
    // Positive signal - never escalates past info.
    computeSeverity: ({ count }) => (count === 0 ? "none" : "info"),
    sparkPath: (wsId) => `/workspaces/${wsId}/dashboard/metric-sparkline?metric=shipped_this_week&days=14`,
    sparkColor: tokens.status.successLight,
  },
};

// Dashboard v3 KPI set per `PageMomentum.jsx:963-986` mockup - these four
// all have `sparkPath` wired so the "Needs your attention" strip renders
// sparklines per design. Pre-2026-05-17 the defaults pointed at the old
// "inbox" set (drift / agent_actions / decisions / pace_insights), none of
// which had sparkPath, so prod showed flat tiles. The original keys are
// still in the registry - users who prefer the inbox view can restore via
// the slot picker. Users with an explicit `dashboard_attention_slots`
// preference are unaffected (parseSlotPref only falls back to defaults
// when the column is NULL or invalid).
export const DEFAULT_SLOT_KEYS = ["drift_score", "velocity_blockers", "on_track_krs", "shipped_this_week"] as const;

// Fill-ins, in order, for default slots whose feature is off (Cloud Free, self-host).
const FALLBACK_SLOT_KEYS = ["at_risk_krs", "overdue_checkins", "pace_insights"];

/** Slot keys the workspace can use: a slot with a `feature` needs it on. Unknown features count as on. */
export function availableSlotKeys(features?: Record<string, boolean>): string[] {
  return Object.values(ATTENTION_SLOT_REGISTRY)
    .filter((d) => !d.feature || features?.[d.feature] !== false)
    .map((d) => d.key);
}

export function parseSlotPref(raw: string | null, features?: Record<string, boolean>): string[] {
  const available = new Set(availableSlotKeys(features));
  const parts = (raw ?? "").split(",").map((s) => s.trim()).filter((k) => available.has(k));
  if (parts.length === 4) return parts;
  return [...DEFAULT_SLOT_KEYS, ...FALLBACK_SLOT_KEYS].filter((k) => available.has(k)).slice(0, 4);
}
