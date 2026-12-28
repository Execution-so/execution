import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import type { PersonalView, PlanningBoard, PlanningAction } from "@shared/roadmap-planning";
import { toast } from "sonner";

async function read<T>(url: string): Promise<T> {
  return (await (await apiRequest("GET", url)).json()).data;
}
export function usePersonalViews() {
  const { currentWorkspace, user } = useAuth();
  const qc = useQueryClient();
  const url = `/api/workspaces/${currentWorkspace?.id}/roadmaps/me/views`;
  const queryKey = [url, user?.id];
  const list = useQuery({
    queryKey,
    queryFn: () => read<PersonalView[]>(url),
    enabled: !!user?.id && !!currentWorkspace?.id,
    retry: false,
  });
  const change = useMutation({
    mutationFn: async (arg: string | Omit<PersonalView, "id">) => {
      if (typeof arg === "string") await apiRequest("DELETE", url + "/" + arg);
      else await apiRequest("POST", url, arg);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey }),
    onError: (e) => toast.error(e.message),
  });
  return { list, change };
}

export function usePlanningBoard(ws: string) {
  const qc = useQueryClient();
  const url = `/api/workspaces/${ws}/roadmaps/workspace/planning`;
  const board = useQuery({ queryKey: [url], queryFn: () => read<PlanningBoard>(url), enabled: !!ws, retry: false });
  const save = useMutation({
    mutationFn: async ({ revision, change }: { revision: number; change: PlanningAction }): Promise<PlanningBoard> =>
      (await (await apiRequest("POST", url, { revision, change })).json()).data,
    onSuccess: async (next, { change }) => {
      await qc.cancelQueries({ queryKey: [url] });
      qc.setQueryData([url], next);
      if (change.action === "schedule") {
        for (const path of ["initiatives", "initiatives/roadmap-data"])
          void qc.invalidateQueries({ queryKey: [`/api/workspaces/${ws}/${path}`] });
        void qc.invalidateQueries({ queryKey: ["roadmaps", ws] });
      }
    },
    onError: (e) => {
      toast.error(e.message.replace(/^\d+: /, ""));
      if (e.message.startsWith("409")) void board.refetch();
    },
  });
  return { board, save };
}
