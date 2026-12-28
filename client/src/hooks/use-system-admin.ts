import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, getAuthHeaders } from "@/lib/queryClient";
import { useAuth } from "@/context/AuthContext";

// ============================================================================
// TYPES
// ============================================================================

export interface BetaApplicationItem {
  id: string;
  email: string;
  companyName: string;
  jobTitle: string | null;
  teamSize: string | null;
  status: "pending" | "approved" | "rejected";
  reviewedAt: string | null;
  adminNotes: string | null;
  createdAt: string;
  updatedAt: string;
  reviewer: {
    id: string;
    fullName: string;
    email: string;
  } | null;
}

export interface PlatformUser {
  id: string;
  email: string;
  fullName: string;
  jobTitle: string | null;
  status: string;
  isSystemAdmin: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  workspaceCount: number;
}

export interface PlatformStats {
  platformStats: {
    totalUsers: number;
    activeUsers: number;
    totalWorkspaces: number;
  };
  betaStats: {
    pending: number;
    approved: number;
    rejected: number;
    total: number;
  };
}

export interface BetaFeedbackItem {
  id: string;
  rating: number | null;
  feedbackText: string;
  status: string;
  allowFollowup: boolean;
  createdAt: string;
  user: {
    id: string;
    fullName: string;
    email: string;
  } | null;
  workspace: {
    id: string;
    name: string;
  } | null;
}

// ============================================================================
// HOOKS
// ============================================================================

export function useSystemAdminStats() {
  return useQuery<PlatformStats>({
    queryKey: ["system-admin", "stats"],
    queryFn: async () => {
      const res = await fetch("/api/system-admin/stats", {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch stats");
      return (await res.json()).data;
    },
  });
}

export function useBetaApplications(status?: string) {
  return useQuery<BetaApplicationItem[]>({
    queryKey: ["system-admin", "beta-applications", status],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      const res = await fetch(`/api/system-admin/beta-applications?${params}`, {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch applications");
      const { data } = await res.json();
      return data.applications;
    },
  });
}

export function useApproveBetaApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNotes }: { id: string; adminNotes?: string }) => {
      const res = await apiRequest("PATCH", `/api/system-admin/beta-applications/${id}/approve`, {
        adminNotes,
      });
      if (!res.ok) throw new Error("Failed to approve");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["system-admin"] });
    },
  });
}

export function useRejectBetaApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNotes }: { id: string; adminNotes?: string }) => {
      const res = await apiRequest("PATCH", `/api/system-admin/beta-applications/${id}/reject`, {
        adminNotes,
      });
      if (!res.ok) throw new Error("Failed to reject");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["system-admin"] });
    },
  });
}

export function usePlatformUsers(opts?: { status?: string; search?: string }) {
  return useQuery<PlatformUser[]>({
    queryKey: ["system-admin", "users", opts?.status, opts?.search],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (opts?.status) params.set("status", opts.status);
      if (opts?.search) params.set("search", opts.search);
      const res = await fetch(`/api/system-admin/users?${params}`, {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch users");
      const { data } = await res.json();
      return data.users;
    },
  });
}

export function useDeleteUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest("DELETE", `/api/system-admin/users/${userId}`);
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to delete user");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["system-admin"] });
    },
  });
}

export function useAllBetaFeedback() {
  return useQuery<BetaFeedbackItem[]>({
    queryKey: ["system-admin", "beta-feedback"],
    queryFn: async () => {
      const res = await fetch("/api/system-admin/beta-feedback", {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch feedback");
      const { data } = await res.json();
      return data.feedback;
    },
  });
}

// ============================================================================
// WORKSPACE MANAGEMENT
// ============================================================================

export interface AdminWorkspace {
  id: string;
  name: string;
  plan: string;
  subscriptionTier: string;
  monthlyTokenBudget: number;
  monthlyTokensUsed: number;
  memberCount: number;
  ownerEmail: string | null;
  usagePercent: number;
  /** Trial ended unpaid, or Cloud free: read-only until converted (decision 0016). */
  locked: boolean;
  /** Cloud trial is currently active and not yet converted. */
  isTrialing?: boolean;
  /** The Stripe subscription's last status, null when the workspace has none. */
  stripeSubscriptionStatus: string | null;
  createdAt: string;
}

export function useAdminWorkspaces() {
  return useQuery<AdminWorkspace[]>({
    queryKey: ["system-admin", "workspaces"],
    queryFn: async () => {
      const res = await fetch("/api/system-admin/workspaces", {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch workspaces");
      const { data } = await res.json();
      return data.workspaces;
    },
  });
}

export function useChangeTier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ workspaceId, tier }: { workspaceId: string; tier: string }) => {
      const res = await apiRequest("PATCH", `/api/system-admin/workspaces/${workspaceId}/tier`, { tier });
      if (!res.ok) throw new Error("Failed to change tier");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["system-admin"] });
    },
  });
}

export function useResetWorkspaceUsage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (workspaceId: string) => {
      const res = await apiRequest("POST", `/api/system-admin/workspaces/${workspaceId}/reset-usage`);
      if (!res.ok) throw new Error("Failed to reset usage");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["system-admin"] });
    },
  });
}

// ============================================================================
// WAITLIST
// ============================================================================

export interface WaitlistAdminRow {
  id: string;
  email: string;
  source: string;
  referer: string | null;
  details?: { company?: string; teamSize?: string; workLives?: string } | null;
  createdAt: string;
}

// ============================================================================
// READ GAPS (metric resolver feedback loop)
// ============================================================================

export interface ReadGapRow {
  tool: string;
  targetKey: string;
  reason: string;
  occurrences: number;
  demandCount: number;
}

export function useReadGaps() {
  return useQuery<ReadGapRow[]>({
    queryKey: ["system-admin", "read-gaps"],
    queryFn: async () => {
      const res = await fetch("/api/system-admin/read-gaps", {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch read gaps");
      const json = await res.json();
      return json.data as ReadGapRow[];
    },
  });
}

// ============================================================================
// CATALOG HEALTH (integration catalog rows carrying a health flag)
// ============================================================================

export interface CatalogHealthRow {
  catalogKey: string;
  displayName: string;
  healthIssue: string;
  healthReason: string | null;
  healthSince: string | null;
}

export function useCatalogHealth() {
  return useQuery<CatalogHealthRow[]>({
    queryKey: ["system-admin", "catalog-health"],
    queryFn: async () => {
      const res = await fetch("/api/system-admin/catalog-health", {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch catalog health");
      const json = await res.json();
      return json.data as CatalogHealthRow[];
    },
  });
}

export function useWaitlistAdminList(params: { q: string; limit: number; offset: number }) {
  return useQuery<{ rows: WaitlistAdminRow[]; total: number }>({
    queryKey: ["system-admin", "waitlist", params],
    queryFn: async () => {
      const search = new URLSearchParams({
        limit: String(params.limit),
        offset: String(params.offset),
        ...(params.q ? { q: params.q } : {}),
      });
      const res = await fetch(`/api/system-admin/waitlist?${search.toString()}`, {
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Waitlist fetch failed");
      return (await res.json()).data;
    },
    staleTime: 30_000,
  });
}
