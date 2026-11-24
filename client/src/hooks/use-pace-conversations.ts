import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";

export interface PaceConversation {
  id: string;
  title: string | null;
  updatedAt: string;
  createdAt: string;
  messageCount: number;
}

function getHeaders(workspaceId: string): Record<string, string> {
  const headers: Record<string, string> = {
    "x-workspace-id": workspaceId,
  };
  const token = localStorage.getItem("accessToken");
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

export function usePaceConversations() {
  const { currentWorkspace } = useAuth();

  return useQuery<PaceConversation[]>({
    queryKey: ["pace-conversations", currentWorkspace?.id],
    queryFn: async () => {
      const res = await fetch("/api/pulse/conversations", {
        headers: getHeaders(currentWorkspace!.id),
      });
      if (!res.ok) throw new Error("Failed to fetch conversations");
      const { data } = await res.json();
      return data.conversations;
    },
    enabled: !!currentWorkspace,
    staleTime: 30_000,
  });
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  const { currentWorkspace } = useAuth();

  return useMutation({
    mutationFn: async (title?: string) => {
      const res = await fetch("/api/pulse/conversations", {
        method: "POST",
        headers: {
          ...getHeaders(currentWorkspace!.id),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(title ? { title } : {}),
      });
      if (!res.ok) throw new Error("Failed to create conversation");
      const { data } = await res.json();
      return data.conversation as PaceConversation;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pace-conversations", currentWorkspace?.id] });
    },
  });
}

export function useRenameConversation() {
  const queryClient = useQueryClient();
  const { currentWorkspace } = useAuth();

  return useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const res = await fetch(`/api/pulse/conversations/${id}`, {
        method: "PATCH",
        headers: {
          ...getHeaders(currentWorkspace!.id),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) throw new Error("Failed to rename conversation");
      const { data } = await res.json();
      return data.conversation as { id: string; title: string };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pace-conversations", currentWorkspace?.id] });
    },
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  const { currentWorkspace } = useAuth();

  return useMutation({
    mutationFn: async (conversationId: string) => {
      const res = await fetch(`/api/pulse/conversations/${conversationId}`, {
        method: "DELETE",
        headers: getHeaders(currentWorkspace!.id),
      });
      if (!res.ok) throw new Error("Failed to delete conversation");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pace-conversations", currentWorkspace?.id] });
    },
  });
}
