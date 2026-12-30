import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InterviewResume, OnboardingDraftSummary } from "@shared/onboarding";

interface UseOnboardingDraftReturn {
  resume?: InterviewResume;
  draft: OnboardingDraftSummary | null;
  isLoading: boolean;
  isError: boolean;
  commit: () => Promise<void>;
  discard: () => Promise<void>;
  isCommitting: boolean;
  isDiscarding: boolean;
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("accessToken");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function useOnboardingDraft(workspaceId: string | undefined, userId?: string): UseOnboardingDraftReturn {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["onboarding-draft", workspaceId, userId],
    queryFn: async () => {
      const res = await fetch(`/api/onboarding/draft?resume=1`, {
        headers: {
          ...authHeaders(),
          "x-workspace-id": workspaceId!,
        },
      });
      if (!res.ok) throw new Error(`GET /draft failed: ${res.status}`);
      const body: { data: { draft: OnboardingDraftSummary | null; resume?: InterviewResume } } = await res.json();
      return body.data;
    },
    enabled: !!workspaceId,
    staleTime: 0,
  });

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !query.data?.draft) throw new Error("No draft to commit");
      const res = await fetch("/api/onboarding/draft/commit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
          "x-workspace-id": workspaceId,
        },
        body: JSON.stringify({ workspaceId, planId: query.data.draft.planId }),
      });
      if (!res.ok) throw new Error(`Commit failed: ${res.status}`);
      return res.json() as Promise<{ success: boolean; planId: string }>;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["onboarding-draft", workspaceId] });
      queryClient.invalidateQueries({ queryKey: ["currentUser"] });
      queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "dashboard"] });
    },
  });

  const discardMutation = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !query.data?.draft) throw new Error("No draft to discard");
      const res = await fetch("/api/onboarding/draft/discard", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
          "x-workspace-id": workspaceId,
        },
        body: JSON.stringify({ workspaceId, planId: query.data.draft.planId }),
      });
      if (!res.ok) throw new Error(`Discard failed: ${res.status}`);
      return res.json() as Promise<{ success: boolean }>;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["onboarding-draft", workspaceId] });
    },
  });

  return {
    draft: query.data?.draft ?? null,
    resume: query.data?.resume,
    isLoading: query.isLoading,
    isError: query.isError,
    commit: async () => {
      await commitMutation.mutateAsync();
    },
    discard: async () => {
      await discardMutation.mutateAsync();
    },
    isCommitting: commitMutation.isPending,
    isDiscarding: discardMutation.isPending,
  };
}
