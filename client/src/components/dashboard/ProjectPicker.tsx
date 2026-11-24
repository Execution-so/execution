import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Search, FolderKanban } from "lucide-react";
import { cn } from "@/lib/utils";

export interface IntegrationProject {
  id: string;
  key?: string;
  name: string;
  state?: string;
  issueCount?: number;
}

interface ProjectPickerProps {
  isOpen: boolean;
  onClose: () => void;
  projects: IntegrationProject[];
  isLoading: boolean;
  onSelect: (project: IntegrationProject) => void;
  integrationName: string;
}

export function ProjectPicker({
  isOpen,
  onClose,
  projects,
  isLoading,
  onSelect,
  integrationName,
}: ProjectPickerProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    (p.key && p.key.toLowerCase().includes(search.toLowerCase()))
  );

  const handleConfirm = () => {
    const project = projects.find((p) => p.id === selectedId);
    if (project) {
      onSelect(project);
      setSelectedId(null);
      setSearch("");
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) { onClose(); setSelectedId(null); setSearch(""); } }}>
      <DialogContent className="bg-card border-border text-foreground max-w-md">
        <DialogHeader>
          <DialogTitle>Link to {integrationName} Project</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Select a {integrationName} project to sync progress automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={14} />
          <Input
            placeholder="Search projects..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 bg-muted border-border text-foreground text-sm"
          />
        </div>

        <div className="max-h-64 overflow-y-auto space-y-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">
              {search ? "No projects match your search" : `No projects found in ${integrationName}`}
            </div>
          ) : (
            filtered.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => setSelectedId(project.id)}
                className={cn(
                  "w-full flex items-center gap-3 p-3 rounded-lg text-left transition-colors",
                  selectedId === project.id
                    ? "bg-primary/10 border border-primary/20"
                    : "hover:bg-muted border border-transparent"
                )}
              >
                <FolderKanban size={16} className={cn(
                  selectedId === project.id ? "text-primary" : "text-muted-foreground"
                )} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-foreground truncate">
                    {project.key ? `${project.key} - ${project.name}` : project.name}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {project.issueCount !== undefined && project.issueCount > 0
                      ? `${project.issueCount} issues`
                      : integrationName === "Jira" ? "Jira project" : `${project.issueCount ?? 0} issues`}
                  </div>
                </div>
                {project.state && (
                  <div className="text-[10px] text-muted-foreground uppercase">{project.state}</div>
                )}
              </button>
            ))
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} className="text-muted-foreground">
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!selectedId}
            className="bg-primary hover:bg-primary/90"
          >
            Link Project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
