import { MutationCache, QueryClient, QueryFunction } from "@tanstack/react-query";
import { toast } from "sonner";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = await res.text();
    let message = text || res.statusText;
    if (text) {
      try {
        const body = JSON.parse(text);
        if (body && typeof body === "object") {
          message = body.error || body.message || text;
        }
      } catch {
        // not JSON - fall through with raw text
      }
    }
    throw new Error(`${res.status}: ${message}`);
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem("accessToken");
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  return {};
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
  options?: { workspaceId: string },
): Promise<Response> {
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
  };

  if (options?.workspaceId) headers["x-workspace-id"] = options.workspaceId;
  if (data) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey.join("/") as string, {
      credentials: "include",
      headers: getAuthHeaders(),
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

/**
 * The default query fn for a route that answers `{ success, data }`: the cache
 * holds `data`, so every reader of the key sees the payload, not the envelope.
 */
export const dataQueryFn: QueryFunction<any> = async (context) => {
  const body = (await getQueryFn<{ data: unknown }>({ on401: "throw" })(context)) as { data: unknown };
  return body.data;
};

/** A write refused because the workspace's trial ended unpaid (402 TRIAL_ENDED, decision 0016). */
export function isTrialEnded(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("402:");
}

const TRIAL_ENDED_TOAST =
  "This workspace is read-only. An owner or admin can choose Team or Business in Billing. Unpaid workspaces may be deleted at least 90 days after the trial or plan ends.";

/**
 * Some hooks call fetch themselves and throw their own text with no status. Then the
 * current workspace's cached trial status says whether the lock refused the write.
 * A hook whose write is allowed while locked (the plan request) opts out with meta.ownsErrors.
 */
function lockedWithoutStatus(error: unknown, meta: Record<string, unknown> | undefined): boolean {
  if (!(error instanceof Error) || /^\d{3}:/.test(error.message) || meta?.ownsErrors) return false;
  const workspaceId = localStorage.getItem("currentWorkspaceId");
  return queryClient.getQueryData<{ locked?: boolean }>(["billing", "trial", workspaceId ?? undefined])?.locked === true;
}

export const queryClient: QueryClient = new QueryClient({
  // One toast for every write a locked workspace refuses (the id dedupes a burst),
  // and the trial status refetches so the banner shows the lock without a reload.
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (isTrialEnded(error)) {
        toast.error((error as Error).message.replace(/^402:\s*/, ""), { id: "trial-ended" });
        void queryClient.invalidateQueries({ queryKey: ["billing", "trial"] });
      } else if (lockedWithoutStatus(error, mutation.meta)) {
        toast.error(TRIAL_ENDED_TOAST, { id: "trial-ended" });
      }
    },
  }),
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000, // 5 minutes
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
