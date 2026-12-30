/**
 * Drift Radar - frontend hooks.
 *
 * Mirrors the use-predictions.ts pattern for FeatureGated detection so the
 * page can render an upgrade card when the workspace tier doesn't include
 * driftRadarBasic.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { getAuthHeaders } from "@/lib/queryClient";

export type DriftSignalType =
  | "goal"
  | "focus"
  | "execution"
  | "momentum"
  | "composite"
  | "customer_signal"
  | "source_conflict";
export type DriftSeverity = "low" | "medium" | "high";
export type DriftFindingStatus = "new" | "acknowledged" | "snoozed" | "resolved" | "accepted";

export interface DriftBreakdown {
  version?: number;
  goal: number | null;
  execution: number | null;
  momentum: number | null;
  ownerEngagement: number;
  focus: number | null;
  effectiveWeights?: Record<string, number>;
}

// CS-signals chapter - breakdown shape for customer_signal findings (DR2).
// Kept as a separate interface so composite/goal/execution findings retain
// strong types on their 5-axis fields; Tasks 13/15 do the real rendering.
export interface CsDriftBreakdown {
  kind: "customer_signal";
  ratio: number | null; // null = zero-baseline (rendered as "well above")
  recent: number;
  baseline: number;
  signalKey: string;
  source: string;
}

export function isCsBreakdown(
  b: DriftFinding["signalBreakdown"],
): b is CsDriftBreakdown {
  return (b as CsDriftBreakdown)?.kind === "customer_signal";
}

// Breakdown for source_conflict findings: the readings that disagree. The
// cards render the claim and the stat evidence, so nothing reads this yet.
export interface SourceConflictBreakdown {
  kind: "source_conflict";
  sources: Array<{ source: string; label: string; value: number; observedAt: string }>;
}

/** Anchored on a Key Result, not an initiative (customer_signal and
 * source_conflict today): no owner, no five-axis breakdown, and the Key Result
 * is what the card names and links to. */
export function isKrAnchored(f: Pick<DriftFinding, "initiativeId" | "keyResultId">): boolean {
  return f.initiativeId == null && f.keyResultId != null;
}

export interface DriftEvidenceItem {
  type: string;
  id: string;
  label: string;
  url?: string;
}

export interface DriftFindingOwner {
  fullName: string;
  avatarUrl: string | null;
}

export interface DriftFinding {
  id: string;
  workspaceId: string;
  initiativeId: string | null;
  objectiveId: string | null;
  signalType: DriftSignalType;
  driftScore: string; // numeric stringified by drizzle
  severity: DriftSeverity;
  signalBreakdown: DriftBreakdown | CsDriftBreakdown | SourceConflictBreakdown;
  signalAgreementCount: number;
  claim: string;
  evidence: DriftEvidenceItem[];
  suggestedAction: string | null;
  status: DriftFindingStatus;
  snoozedUntil: string | null;
  periodStart: string;
  periodEnd: string;
  computedAt: string;
  createdAt: string;
  updatedAt: string;
  // Ch.4 v1.1 - server attaches the initiative owner (when the finding has an
  // initiativeId) so PaceDriftCallout can render the action chip. Older clients
  // and the by-initiative endpoint return findings without this field; treat
  // as optional + null-tolerant.
  initiative?: { owner: DriftFindingOwner } | null;
  // KR-anchored findings (customer_signal, source_conflict; DR2).
  // null on composite rows. Attached at read time by attachKrAnchors.
  keyResultId?: string | null;
  // `owner` feeds the Pace narrative's action chip on these findings, the way
  // `initiative.owner` does on the others. Absent on older payloads.
  keyResult?: { id: string; title: string; planId: string; owner?: DriftFindingOwner | null } | null;
}

class DriftFeatureGatedError extends Error {
  constructor() {
    super("Drift Radar requires upgrade");
  }
}

export function useDriftFindings() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  // Known-off feature: skip the call the server would 403.
  const featureOff = currentWorkspace?.features?.driftRadarBasic === false;

  const query = useQuery<DriftFinding[]>({
    queryKey: [`/api/workspaces/${workspaceId}/drift-radar/findings`],
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/drift-radar/findings`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (res.status === 403) throw new DriftFeatureGatedError();
      if (!res.ok) throw new Error(`Failed to load drift findings (${res.status})`);
      const json = await res.json();
      // data is now { items, count } - unwrap to keep hook return type stable
      return json.data?.items ?? json.data ?? [];
    },
    enabled: !!workspaceId && !featureOff,
    staleTime: 60 * 1000,
    retry: false, // matches the app-wide QueryClient default (queryClient.ts) - feature-gated 403s never retried anyway
  });

  return { ...query, isFeatureGated: featureOff || query.error instanceof DriftFeatureGatedError };
}

/**
 * Single-initiative active drift finding.
 *
 * Used by the InitiativeDetail Hero pill to surface drift state without
 * bouncing the user to the Drift Radar page. Returns null when nothing is
 * active. Treats 403 (tier-gated) as "no finding" rather than throwing -
 * the pill should disappear gracefully on free-tier workspaces.
 */
export function useInitiativeDriftFinding(
  workspaceId: string | null,
  initiativeId: string | null,
) {
  // Known-off feature (Cloud Free, self-host): skip the call, as useDriftFindings does.
  const featureOff = useAuth().currentWorkspace?.features?.driftRadarBasic === false;
  return useQuery<DriftFinding | null>({
    queryKey: [
      `/api/workspaces/${workspaceId}/drift-radar/findings/by-initiative/${initiativeId}`,
    ],
    queryFn: async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/drift-radar/findings/by-initiative/${initiativeId}`,
        {
          credentials: "include",
          headers: getAuthHeaders(),
        },
      );
      if (res.status === 403 || res.status === 404) return null;
      if (!res.ok) throw new Error(`Drift fetch failed (${res.status})`);
      const json = await res.json();
      return (json.data ?? null) as DriftFinding | null;
    },
    enabled: !!workspaceId && !!initiativeId && !featureOff,
    staleTime: 30 * 1000,
  });
}

export interface FocusDriftBreakdownRow {
  initiativeId: string;
  initiativeTitle: string;
  statedShare: number;
  actualShare: number;
  delta: number;
}

export interface FocusDriftData {
  score: number | null;
  reason?: "insufficient_data" | "no_active_initiatives" | "no_tagged_attention";
  taggedMessageCount: number;
  totalUserMessageCount: number;
  offStrategyShare: number;
  breakdown: FocusDriftBreakdownRow[];
  computedAt: string;
  requiredMessages: number;
  lookbackDays: number;
}

interface FocusDriftGated {
  gated: true;
  feature?: string;
}

function isFocusDriftGated(v: unknown): v is FocusDriftGated {
  return !!v && typeof v === "object" && (v as FocusDriftGated).gated === true;
}

export function useFocusDrift() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  const query = useQuery<FocusDriftData | FocusDriftGated>({
    queryKey: [`/api/workspaces/${workspaceId}/drift-radar/focus-drift`],
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/drift-radar/focus-drift`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      // A workspace without driftRadarFull gets 200 { data: { gated: true, feature } },
      // which the last line returns as it is. An older server (mid-deploy) still 403s
      // with { error, feature, currentTier }: resolve that to the same gated state
      // instead of throwing, so it never becomes a query error.
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}) as Record<string, unknown>);
        return { gated: true, feature: typeof body.feature === "string" ? body.feature : undefined };
      }
      const json = await res.json();
      return json.data;
    },
    enabled: !!workspaceId,
    staleTime: 60 * 1000,
    retry: false, // matches the app-wide QueryClient default (queryClient.ts) - feature-gated 403s never retried anyway
  });

  const isFeatureGated = isFocusDriftGated(query.data);

  return {
    ...query,
    data: isFeatureGated ? undefined : (query.data as FocusDriftData | undefined),
    isFeatureGated,
  };
}

export function useDriftFindingMutations() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/drift-radar/findings`] });

  async function postAction(id: string, action: "snooze" | "acknowledge" | "resolve" | "accept", body?: unknown) {
    const res = await fetch(`/api/workspaces/${workspaceId}/drift-radar/findings/${id}/${action}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Failed to ${action} drift finding`);
    return res.json();
  }

  const snooze = useMutation({
    mutationFn: (vars: { id: string; days?: number }) => postAction(vars.id, "snooze", { days: vars.days ?? 7 }),
    onSuccess: invalidate,
  });

  const acknowledge = useMutation({
    mutationFn: (id: string) => postAction(id, "acknowledge"),
    onSuccess: invalidate,
  });

  const resolve = useMutation({
    mutationFn: (id: string) => postAction(id, "resolve"),
    onSuccess: invalidate,
  });

  const accept = useMutation({
    mutationFn: (id: string) => postAction(id, "accept"),
    onSuccess: invalidate,
  });

  const recompute = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/drift-radar/recompute`, {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to recompute drift radar");
      return res.json();
    },
    onSuccess: () => {
      // Refresh the initiative popover, Focus panel and cached explanations as well.
      const base = `/api/workspaces/${workspaceId}/drift-radar/`;
      return queryClient.invalidateQueries({
        predicate: ({ queryKey: [key, ws] }) =>
          (typeof key === "string" && key.startsWith(base)) ||
          (key === "drift-finding-pace-narrative" && ws === workspaceId),
      });
    },
  });

  return { snooze, acknowledge, resolve, accept, recompute };
}
