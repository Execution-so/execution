import { useState } from "react";
import posthog from "posthog-js";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  RefreshCw,
  Unlink,
  LinkIcon,
  Info,
  Loader2,
  ExternalLink,
  FolderKanban,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { ProjectPicker, type IntegrationProject } from "./ProjectPicker";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

type IntegrationType = "linear" | "jira";

interface IntegrationSyncSectionProps {
  initiative: {
    id: string;
    workspaceId: string;
    externalLink: string | null;
    externalIntegrationType: string | null;
    externalIntegrationId: string | null;
    externalLastSyncedAt: string | null;
    progressPercentage: string | null;
    status: string;
  };
  canEdit: boolean;
  integrationType: IntegrationType;
}

const INTEGRATION_LABELS: Record<IntegrationType, string> = {
  linear: "Linear",
  jira: "Jira",
};

export function IntegrationSyncSection({ initiative, canEdit, integrationType }: IntegrationSyncSectionProps) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id || "";
  const queryClient = useQueryClient();
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  const label = INTEGRATION_LABELS[integrationType];
  const isLinked = initiative.externalIntegrationType === integrationType && !!initiative.externalIntegrationId;

  // Check if this integration is connected
  const { data: integrationsData } = useQuery({
    queryKey: [`/api/workspaces/${workspaceId}/integrations`],
    enabled: !!workspaceId,
  });
  const hasIntegration = (integrationsData as Record<string, unknown>)?.data
    ? (
        (integrationsData as { data: Array<{ integrationType: string; status: string }> }).data
      ).some((i) => i.integrationType === integrationType && i.status === "active")
    : false;

  // Fetch projects (only when picker is open)
  const { data: projectsData, isLoading: projectsLoading } = useQuery<{ success: boolean; data: IntegrationProject[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/integrations/${integrationType}/projects`],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/workspaces/${workspaceId}/integrations/${integrationType}/projects`);
      return res.json();
    },
    enabled: !!workspaceId && isPickerOpen && !!hasIntegration,
  });

  // Link mutation
  const linkMutation = useMutation({
    mutationFn: async (project: IntegrationProject) => {
      const linkData: Record<string, string | null> = {
        externalIntegrationType: integrationType,
        externalIntegrationId: integrationType === "jira" ? (project.key || project.id) : project.id,
        externalLink: integrationType === "jira"
          ? null // Jira link will be set by backend or left as project key reference
          : `https://linear.app/project/${project.id}`,
      };
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/initiatives/${initiative.id}`, linkData);
      return (await res.json()).data;
    },
    onSuccess: () => {
      posthog.capture("initiative_linked_integration", { integrationType });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiative.id}`] });
      toast.success(`Linked to ${label} project`);
      syncMutation.mutate();
    },
  });

  // Unlink mutation
  const unlinkMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/initiatives/${initiative.id}`, {
        externalIntegrationType: null,
        externalIntegrationId: null,
        externalLink: null,
      });
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiative.id}`] });
      toast.success(`Unlinked from ${label} project`);
    },
  });

  // Sync mutation
  const syncMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/initiatives/${initiative.id}/sync`);
      return res.json();
    },
    onSuccess: (data: { syncResult?: { issueStats?: { completed: number; total: number } } }) => {
      posthog.capture("initiative_synced", { integrationType });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiative.id}`] });
      if (data.syncResult?.issueStats) {
        const stats = data.syncResult.issueStats;
        toast.success(`Synced: ${stats.completed}/${stats.total} issues completed`);
      } else {
        toast.success("Sync complete");
      }
    },
    onError: () => {
      toast.error(`Sync failed. Check your ${label} connection.`);
    },
  });

  if (!isLinked) {
    return (
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="text-xs text-muted-foreground uppercase tracking-wider font-medium mb-3">
          {label} Integration
        </div>
        {!hasIntegration ? (
          <div className="text-sm text-muted-foreground">
            <LinkIcon size={14} className="inline mr-1.5 opacity-50" />
            Connect {label} in{" "}
            <a href="/settings" className="text-primary hover:underline">Settings &gt; Integrations</a>
            {" "}first
          </div>
        ) : canEdit ? (
          <>
            <p className="text-sm text-muted-foreground mb-3">
              Link this initiative to a {label} project to auto-sync progress.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="border-border text-muted-foreground hover:text-foreground gap-2"
              onClick={() => setIsPickerOpen(true)}
            >
              <FolderKanban size={14} /> Link to {label} Project
            </Button>
          </>
        ) : (
          <div className="text-sm text-muted-foreground">
            <LinkIcon size={14} className="inline mr-1.5 opacity-50" />
            Not linked to {label}
          </div>
        )}

        <ProjectPicker
          isOpen={isPickerOpen}
          onClose={() => setIsPickerOpen(false)}
          projects={projectsData?.data || []}
          isLoading={projectsLoading}
          integrationName={label}
          onSelect={(project) => {
            linkMutation.mutate(project);
            setIsPickerOpen(false);
          }}
        />
      </div>
    );
  }

  const progress = parseFloat(initiative.progressPercentage || "0");
  const lastSynced = initiative.externalLastSyncedAt
    ? formatDistanceToNow(new Date(initiative.externalLastSyncedAt), { addSuffix: true })
    : "Never";

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
          {label} Integration
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <button className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-muted-foreground">
              <Info size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-xs bg-popover border-border text-muted-foreground text-xs leading-relaxed">
            <p className="font-medium text-foreground mb-1">How sync works</p>
            <p>Progress = completed issues / total issues in the linked {label} project.</p>
            <p className="mt-1">Status is derived automatically:</p>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              <li>All issues done = Completed</li>
              <li>Any in progress = Active</li>
              <li>All in backlog = Planned</li>
              {integrationType === "linear" && <li>All cancelled = Cancelled</li>}
            </ul>
            <p className="mt-1 text-muted-foreground">Syncs automatically every hour. Manual overrides will be replaced on next sync.</p>
          </TooltipContent>
        </Tooltip>
      </div>

      {initiative.externalLink && (
        <a
          href={initiative.externalLink}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 mb-3 text-sm text-primary hover:text-primary hover:underline"
        >
          <FolderKanban size={14} />
          <span className="truncate">{label} Project</span>
          <ExternalLink size={12} className="shrink-0 opacity-50" />
        </a>
      )}

      <div className="mb-3">
        <div className="flex justify-between text-xs mb-1">
          <span className="text-muted-foreground">Progress (auto-synced)</span>
          <span className="font-medium text-foreground">{progress}%</span>
        </div>
        <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
          <div
            className={cn(
              "h-full rounded-full transition-all",
              progress >= 100 ? "bg-(--steady)" :
              progress >= 50 ? "bg-primary" : "bg-muted-foreground"
            )}
            style={{ width: `${Math.min(100, progress)}%` }}
          />
        </div>
      </div>

      <div className="text-xs text-muted-foreground mb-3">
        Last synced: {lastSynced}
      </div>

      {canEdit && (
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="border-border text-muted-foreground hover:text-foreground gap-1.5 h-7 text-xs"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
          >
            {syncMutation.isPending ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <RefreshCw size={12} />
            )}
            Sync Now
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-(--drift) gap-1.5 h-7 text-xs"
            onClick={() => unlinkMutation.mutate()}
            disabled={unlinkMutation.isPending}
          >
            <Unlink size={12} /> Unlink
          </Button>
        </div>
      )}
    </div>
  );
}
