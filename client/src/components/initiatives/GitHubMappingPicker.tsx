import { useState } from "react";
import { Github, Loader2, Plus, Trash2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useGithubInstallation,
  useGithubRepos,
  useRepoBranches,
  useInitiativeMappings,
  useGithubMappingMutations,
  useGithubInstallUrl,
} from "@/hooks/use-github-app";
import { toast } from "sonner";
import { BRAND } from "@shared/brand";

interface GitHubMappingPickerProps {
  initiativeId: string;
}

export function GitHubMappingPicker({ initiativeId }: GitHubMappingPickerProps) {
  const { data: installation, isLoading: instLoading, isFeatureGated } = useGithubInstallation();
  const { data: mappings, isLoading: mapLoading } = useInitiativeMappings(initiativeId);
  const { data: repos, isLoading: reposLoading } = useGithubRepos(!!installation);
  const installUrl = useGithubInstallUrl();
  const { create, remove } = useGithubMappingMutations();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null);

  const { data: branches } = useRepoBranches(selectedRepo);

  if (isFeatureGated) {
    return (
      <div className="bg-muted border border-border rounded-xl p-4">
        <p className="text-xs text-muted-foreground">GitHub mapping is not part of this workspace's plan.</p>
      </div>
    );
  }

  if (instLoading || mapLoading) {
    return (
      <div className="bg-card border border-border rounded-xl p-4 flex items-center justify-center">
        <Loader2 size={16} className="animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!installation) {
    return (
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center gap-3 mb-3">
          <Github size={16} className="text-muted-foreground" />
          <h4 className="text-sm font-bold text-foreground">Link a GitHub repo</h4>
        </div>
        <p className="text-xs text-muted-foreground mb-3 leading-relaxed">
          Install the {BRAND.name} GitHub App to track shipping pulse on this initiative.
        </p>
        <Button
          size="sm"
          onClick={async () => {
            const url = await installUrl.mutateAsync();
            window.location.href = url;
          }}
          disabled={installUrl.isPending}
          className="bg-primary hover:bg-primary/90 text-primary-foreground"
        >
          {installUrl.isPending ? <Loader2 size={12} className="mr-2 animate-spin" /> : <Github size={12} className="mr-2" />}
          Install on GitHub
        </Button>
      </div>
    );
  }

  const handleCreate = async () => {
    if (!selectedRepo) return;
    try {
      await create.mutateAsync({
        initiativeId,
        repoFullName: selectedRepo,
        branchPattern: selectedBranch,
      });
      toast.success("Mapping created");
      setPickerOpen(false);
      setSelectedRepo(null);
      setSelectedBranch(null);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create mapping");
    }
  };

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Github size={16} className="text-muted-foreground" />
          <h4 className="text-sm font-bold text-foreground">GitHub repos</h4>
        </div>
        {!pickerOpen && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPickerOpen(true)}
            className="border-border text-muted-foreground hover:text-foreground hover:bg-muted h-7"
          >
            <Plus size={12} className="mr-1" />
            Map repo
          </Button>
        )}
      </div>

      {/* Active mappings */}
      {mappings && mappings.length > 0 ? (
        <div className="space-y-2 mb-3">
          {mappings.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-2 p-2 rounded-lg bg-muted border border-border"
            >
              <div className="flex-1 min-w-0">
                <div className="text-xs text-foreground truncate font-medium">{m.repoFullName}</div>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  {m.branchPattern || "all branches"}
                  {m.mappingSource === "ai_inferred" && " · AI suggested"}
                </div>
              </div>
              <button
                onClick={() => remove.mutate(m.id)}
                className="text-muted-foreground hover:text-(--drift) transition-colors p-1"
                title="Remove mapping"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        !pickerOpen && (
          <p className="text-xs text-muted-foreground py-2">No repos mapped yet.</p>
        )
      )}

      {/* Picker */}
      {pickerOpen && (
        <div className="space-y-3 mt-3 pt-3 border-t border-border">
          {reposLoading ? (
            <div className="flex items-center justify-center py-3">
              <Loader2 size={14} className="animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              <Select value={selectedRepo ?? ""} onValueChange={setSelectedRepo}>
                <SelectTrigger className="bg-muted border-border text-foreground text-xs h-9">
                  <SelectValue placeholder="Choose repo" />
                </SelectTrigger>
                <SelectContent className="bg-popover border-border text-popover-foreground">
                  {repos?.map((r) => (
                    <SelectItem key={r.id} value={r.full_name}>
                      {r.full_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {selectedRepo && (
                <Select value={selectedBranch ?? "__all__"} onValueChange={(v) => setSelectedBranch(v === "__all__" ? null : v)}>
                  <SelectTrigger className="bg-muted border-border text-foreground text-xs h-9">
                    <SelectValue placeholder="Choose branch (optional)" />
                  </SelectTrigger>
                  <SelectContent className="bg-popover border-border text-popover-foreground">
                    <SelectItem value="__all__">All branches</SelectItem>
                    {branches?.map((b) => (
                      <SelectItem key={b.name} value={b.name}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={handleCreate}
                  disabled={!selectedRepo || create.isPending}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground"
                >
                  {create.isPending ? <Loader2 size={12} className="animate-spin" /> : "Add mapping"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPickerOpen(false);
                    setSelectedRepo(null);
                    setSelectedBranch(null);
                  }}
                  className="border-border text-muted-foreground"
                >
                  Cancel
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
