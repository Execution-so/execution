/**
 * GitHub App frontend hooks.
 */

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { getAuthHeaders } from "@/lib/queryClient";
import { integrationsCopy } from "@/lib/copy/integrations";
import type { GithubAppManifestStart, GithubAppStatus } from "@shared/github-app";
import type {
  PullRequestAssignment,
  PullRequestList,
  PullRequestSuggestResult,
  PullRequestSyncResult,
} from "@shared/github-pull-requests";
import type { SharedReportCreated, SharedReportLink } from "@shared/shared-report";

class GithubFeatureGatedError extends Error {
  constructor() {
    super("GitHub integration requires upgrade");
  }
}

export interface GithubInstallation {
  id: string;
  workspaceId: string;
  installationId: string;
  accountLogin: string;
  accountType: string;
  createdAt: string;
}

export interface GithubRepo {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string;
}

export interface GithubBranch {
  name: string;
  protected: boolean;
}

export interface GithubMapping {
  id: string;
  initiativeId: string;
  workspaceId: string;
  installationId: string;
  repoFullName: string;
  branchPattern: string | null;
  mappingSource: "manual" | "ai_inferred";
  status: "proposed" | "active" | "rejected";
  confidence: string | null;
  sampleEvidence: Array<{ eventId: string; title: string }>;
  createdAt: string;
  updatedAt: string;
  // Populated by the backend join on proposed mappings (Pace Suggestions page)
  initiativeTitle?: string | null;
  initiativeStatus?: string | null;
}

export function useGithubInstallation(enabled = true) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  const query = useQuery<GithubInstallation | null>({
    queryKey: [`/api/workspaces/${workspaceId}/github/installation`],
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/installation`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (res.status === 403) throw new GithubFeatureGatedError();
      const json = await res.json();
      return json.data;
    },
    enabled: enabled && !!workspaceId,
    retry: (_, error) => !(error instanceof GithubFeatureGatedError),
  });

  return { ...query, isFeatureGated: query.error instanceof GithubFeatureGatedError };
}

export function useGithubInstallUrl() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useMutation({
    // returnTo: the page GitHub sends the browser back to. The server honours
    // only the pages on its own list, and Integrations otherwise.
    mutationFn: async (returnTo: string | void) => {
      const query = returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : "";
      const res = await fetch(`/api/workspaces/${workspaceId}/github/install-url${query}`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to get install URL");
      const json = await res.json();
      return json.data.url as string;
    },
  });
}

export interface GithubReturn {
  outcome: "installed" | "error";
  /** Why it failed, as the callback names it. Null on success. */
  reason: string | null;
}

/**
 * The answer the install callback sends back in the address (?github=installed
 * or ?github=error&reason=...). Read once when the page mounts, then cleared
 * from the address so a reload does not say it again.
 */
export function useGithubReturn(): GithubReturn | null {
  const [answer] = useState<GithubReturn | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("github");
    if (outcome !== "installed" && outcome !== "error") return null;
    return { outcome, reason: outcome === "error" ? params.get("reason") : null };
  });
  useEffect(() => {
    if (answer) window.history.replaceState(null, "", window.location.pathname);
  }, [answer]);
  return answer;
}

/** The line a page shows for a failed install, by the reason the callback names. */
export function githubReturnError(answer: GithubReturn): string {
  const copy = integrationsCopy.githubReturn;
  if (answer.reason === "installation_already_linked") return copy.alreadyLinked;
  if (answer.reason === "app_registration_failed") return copy.appFailed;
  if (answer.reason === "trial_ended") return copy.trialEnded;
  return copy.failed;
}

/**
 * Whether this server has a GitHub App, and whether this person may create one
 * from here (a self-hosted server with none, and an admin of its first
 * workspace). Asked only where the answer changes the page.
 */
export function useGithubAppStatus(enabled = true) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<GithubAppStatus>({
    queryKey: [`/api/workspaces/${workspaceId}/github/app`],
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/app`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to read the GitHub App status");
      return (await res.json()).data;
    },
    enabled: !!workspaceId && enabled,
  });
}

/**
 * Starts GitHub's manifest flow. The server describes the app, and the browser
 * posts that description to GitHub as a form, which takes it there. Rejects
 * with the HTTP status as the message when the server refuses.
 */
export function useRegisterGithubApp() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useMutation({
    mutationFn: async (vars: { organization?: string; returnTo: string }) => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/app/manifest`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(vars),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { action, manifest } = (await res.json()).data as GithubAppManifestStart;
      // The app's description goes to GitHub and nowhere else.
      if (!action.startsWith("https://github.com/")) throw new Error("not a GitHub address");
      const form = document.createElement("form");
      form.method = "post";
      form.action = action;
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "manifest";
      field.value = manifest;
      form.append(field);
      document.body.append(form);
      form.submit();
    },
  });
}

export function useGithubRepos(enabled: boolean) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<GithubRepo[]>({
    queryKey: [`/api/workspaces/${workspaceId}/github/repos`],
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/repos`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      return json.data ?? [];
    },
    enabled: !!workspaceId && enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useRepoBranches(repoFullName: string | null) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<GithubBranch[]>({
    queryKey: [`/api/workspaces/${workspaceId}/github/repos/branches`, repoFullName],
    queryFn: async () => {
      if (!repoFullName) return [];
      const [owner, name] = repoFullName.split("/");
      const res = await fetch(
        `/api/workspaces/${workspaceId}/github/repos/${owner}/${name}/branches`,
        { credentials: "include", headers: getAuthHeaders() }
      );
      const json = await res.json();
      return json.data ?? [];
    },
    enabled: !!workspaceId && !!repoFullName,
    staleTime: 5 * 60 * 1000,
  });
}

export function useGithubMappings() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<{ active: GithubMapping[]; proposed: GithubMapping[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/github/mappings`],
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/mappings`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      return json.data ?? { active: [], proposed: [] };
    },
    enabled: !!workspaceId,
  });
}

export function useInitiativeMappings(initiativeId: string | undefined) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<GithubMapping[]>({
    queryKey: [`/api/workspaces/${workspaceId}/github/mappings/initiative/${initiativeId}`],
    queryFn: async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/github/mappings/initiative/${initiativeId}`,
        { credentials: "include", headers: getAuthHeaders() }
      );
      const json = await res.json();
      return json.data ?? [];
    },
    enabled: !!workspaceId && !!initiativeId,
  });
}

export function useGithubMappingMutations() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/github/mappings`] });
  };

  const create = useMutation({
    mutationFn: async (vars: { initiativeId: string; repoFullName: string; branchPattern?: string | null }) => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/mappings`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(vars),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to create mapping");
      }
      return res.json();
    },
    onSuccess: () => invalidate(),
  });

  const accept = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/mappings/${id}/accept`, {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to accept mapping");
      return res.json();
    },
    onSuccess: () => invalidate(),
  });

  const reject = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/mappings/${id}/reject`, {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to reject mapping");
      return res.json();
    },
    onSuccess: () => invalidate(),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/mappings/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to delete mapping");
      return res.json();
    },
    onSuccess: () => invalidate(),
  });

  return { create, accept, reject, remove };
}

// ============================================================================
// Pull requests by Key Result
// ============================================================================

const pullRequestsUrl = (workspaceId: string | undefined) =>
  `/api/workspaces/${workspaceId}/github/pull-requests`;

/** The stored list. Shown at once; usePullRequestSync brings it up to date behind it. */
export function usePullRequests() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<PullRequestList>({
    queryKey: [pullRequestsUrl(workspaceId)],
    queryFn: async () => {
      const res = await fetch(pullRequestsUrl(workspaceId), {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load pull requests");
      return (await res.json()).data;
    },
    enabled: !!workspaceId,
    staleTime: 30 * 1000,
  });
}

/**
 * Asks the server to read GitHub again, when the list mounts and on refetch().
 * A query, not a mutation: "is the list fresh" is state with a stale time (the
 * server's own one minute floor), and a query runs on mount with no effect to
 * get wrong. When GitHub had something new, the list is refetched.
 */
export function usePullRequestSync(enabled: boolean) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();

  return useQuery<PullRequestSyncResult>({
    queryKey: [`${pullRequestsUrl(workspaceId)}/sync`],
    queryFn: async () => {
      const res = await fetch(`${pullRequestsUrl(workspaceId)}/sync`, {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to read GitHub");
      const result = (await res.json()).data as PullRequestSyncResult;
      if (result.status === "synced") {
        queryClient.invalidateQueries({ queryKey: [pullRequestsUrl(workspaceId)] });
      }
      return result;
    },
    enabled: !!workspaceId && enabled,
    staleTime: 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function usePullRequestSorting() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();

  /** Place pull requests under Key Results, or under none. */
  const assign = useMutation({
    mutationFn: async (assignments: PullRequestAssignment[]) => {
      const res = await fetch(`${pullRequestsUrl(workspaceId)}/key-results`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ assignments }),
      });
      if (!res.ok) throw new Error("Failed to sort pull requests");
      return (await res.json()).data as { updated: number };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [pullRequestsUrl(workspaceId)] }),
  });

  /** Pace's proposal for the pull requests nobody has placed. Stores nothing. */
  const suggest = useMutation({
    mutationFn: async () => {
      const res = await fetch(`${pullRequestsUrl(workspaceId)}/suggest`, {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to ask Pace");
      return (await res.json()).data as PullRequestSuggestResult;
    },
  });

  return { assign, suggest };
}

// ============================================================================
// Share links to pull requests by Key Result
// ============================================================================

/**
 * The workspace's live share links, and the two things done to them. `enabled`
 * keeps the list from being asked for until the dialog that shows it is open.
 */
export function useSharedReports(enabled: boolean) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();
  const url = `${pullRequestsUrl(workspaceId)}/shares`;
  const refresh = () => queryClient.invalidateQueries({ queryKey: [url] });

  const links = useQuery<SharedReportLink[]>({
    queryKey: [url],
    queryFn: async () => {
      const res = await fetch(url, { credentials: "include", headers: getAuthHeaders() });
      if (!res.ok) throw new Error("Failed to load share links");
      return (await res.json()).data;
    },
    enabled: !!workspaceId && enabled,
    staleTime: 30 * 1000,
  });

  /** Freezes the report and answers with the link's token, the only time it is ever sent. */
  const create = useMutation({
    mutationFn: async () => {
      const res = await fetch(url, { method: "POST", credentials: "include", headers: getAuthHeaders() });
      // "limit": the workspace holds as many links as it may.
      if (!res.ok) throw new Error(res.status === 409 ? "limit" : "failed");
      return (await res.json()).data as SharedReportCreated;
    },
    onSuccess: refresh,
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`${url}/${id}`, { method: "DELETE", credentials: "include", headers: getAuthHeaders() });
      // Already gone is what was asked for.
      if (!res.ok && res.status !== 404) throw new Error("Failed to revoke the share link");
    },
    onSettled: refresh,
  });

  return { links, create, revoke };
}
