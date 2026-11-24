import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

export interface ActivationData {
  checkinDone: boolean;
  integrationDone: boolean;
  inviteDone: boolean;
  allDone: boolean;
}

export const ACTIVATION_QUERY_KEY = "dashboard-activation" as const;

export function useActivation() {
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;
  return useQuery<ActivationData>({
    queryKey: [ACTIVATION_QUERY_KEY, wsId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/workspaces/${wsId}/dashboard/activation`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "Failed to fetch activation");
      return json.data as ActivationData;
    },
    enabled: !!wsId,
    staleTime: 60_000,
  });
}
