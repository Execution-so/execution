import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { useUpdateObjective } from "@/hooks/use-api";
import type { Objective } from "@/hooks/use-api";

interface EditObjectiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  planId: string;
  objective: Objective;
}

export function EditObjectiveModal({ isOpen, onClose, workspaceId, planId, objective }: EditObjectiveModalProps) {
  const [title, setTitle] = useState(objective.title);
  const [description, setDescription] = useState(objective.description || "");

  const updateObjective = useUpdateObjective(workspaceId, planId, objective.id);

  useEffect(() => {
    if (isOpen) {
      setTitle(objective.title);
      setDescription(objective.description || "");
    }
  }, [isOpen, objective]);

  const handleSubmit = () => {
    if (title.trim().length < 2) {
      toast.error("Objective title must be at least 2 characters.");
      return;
    }

    updateObjective.mutate(
      { title: title.trim(), description: description.trim() || null },
      {
        onSuccess: () => {
          toast.success("Objective updated");
          onClose();
        },
        onError: (err: Error) => {
          toast.error(err.message || "Failed to update objective");
        },
      }
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[540px] bg-card border-border text-foreground p-0 gap-0 overflow-hidden">
        <DialogHeader className="p-6 border-b border-border">
          <DialogTitle className="text-xl font-medium">Edit Objective</DialogTitle>
        </DialogHeader>

        <div className="p-6 space-y-6">
          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Title</label>
            <Input
              placeholder="Objective title"
              className="bg-muted border-border text-foreground"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Description <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              placeholder="Describe what this objective aims to achieve..."
              className="bg-muted border-border text-foreground resize-none min-h-[80px]"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3 bg-card">
          <Button variant="ghost" onClick={onClose} className="text-muted-foreground hover:text-foreground hover:bg-muted">
            Cancel
          </Button>
          <Button
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium px-8"
            onClick={handleSubmit}
            disabled={updateObjective.isPending || title.trim().length < 2}
          >
            {updateObjective.isPending && <Loader2 size={16} className="animate-spin mr-2" />}
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
