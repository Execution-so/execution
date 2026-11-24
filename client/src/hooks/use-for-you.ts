import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

export interface ForYouOverdueItem {
  krId: string;
  krTitle: string;
  planId: string;
  planName: string;
  overdueByDays: number;
}
export interface ForYouDueSoonItem {
  krId: string;
  krTitle: string;
  planId: string;
  planName: string;
  dueInDays: number;
}
export interface ForYouInitiativeItem {
  id: string;
  title: string;
  status: "not_started" | "in_progress" | "blocked";
  teamColor: string | null;
}
export interface ForYouApprovalItem {
  id: string;
  actionType: string;
  linkedInitiativeId: string | null;
  linkedKeyResultId: string | null;
  proposerName: string | null;
  /** F3 3A: lets the rail read a nightly card through the shared label map. */
  source?: string | null;
  observation?: string | null;
  expiresAt: string;
}
export interface ForYouMentionItem {
  id: string;
  title: string;
  snippet: string | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: string;
}
export interface ForYouNudgeItem {
  id: string;
  title: string;
  severity: "low" | "medium" | "high";
  relatedEntityType: string | null;
  relatedEntityId: string | null;
}

export interface ForYouMeta {
  /** ISO date string. Plan's createdAt timestamp for calibration window. */
  planCreatedAt: string | null;
  /** True when workspace has at least one integration with status='active'. */
  hasAnyIntegration: boolean;
  /** Most-recently-connected integration (within 60s window), if any. */
  recentlyConnectedIntegration: {
    type: string;
    connectedAt: string;
  } | null;
}

export interface ForYouPayload {
  overdue:         { items: ForYouOverdueItem[]; count: number };
  needsApproval:   { items: ForYouApprovalItem[]; count: number };
  mentions:        { items: ForYouMentionItem[]; count: number };
  dueSoon:         { items: ForYouDueSoonItem[]; count: number };
  yourInitiatives: { items: ForYouInitiativeItem[]; count: number };
  nudges:          { items: ForYouNudgeItem[]; count: number };
  totalUnread:     number;
  meta:            ForYouMeta;
}

export const FOR_YOU_QUERY_KEY = "for-you" as const;

export function useForYou() {
  const { user, currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;
  const userId = user?.id;
  return useQuery<ForYouPayload>({
    queryKey: [FOR_YOU_QUERY_KEY, wsId, userId],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${wsId}/dashboard/for-you`,
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "Failed to fetch for-you");
      return json.data as ForYouPayload;
    },
    enabled: !!wsId && !!userId,
    staleTime: 30_000,
  });
}
