import posthog from "posthog-js";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, X, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/context/AuthContext";
import { useParentKrLink, type KrRef } from "@/edition";

interface CreateObjectiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  planId: string;
  planName: string;
  teamId?: string | null;
}

interface KrDraft {
  id: string;
  title: string;
  unit: string;
  baseline: string;
  target: string;
  parent: KrRef | null;
}

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

export function CreateObjectiveModal({ isOpen, onClose, workspaceId, planId, planName, teamId }: CreateObjectiveModalProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [krDrafts, setKrDrafts] = useState<KrDraft[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const parentLink = useParentKrLink(workspaceId, teamId);

  const resetForm = () => {
    setTitle("");
    setDescription("");
    setKrDrafts([]);
  };

  const addKr = () => {
    setKrDrafts((prev) => [...prev, { id: generateId(), title: "", unit: "count", baseline: "0", target: "", parent: null }]);
  };

  const updateKr = <K extends keyof KrDraft>(id: string, field: K, value: KrDraft[K]) => {
    setKrDrafts((prev) => prev.map((kr) => (kr.id === id ? { ...kr, [field]: value } : kr)));
  };

  const removeKr = (id: string) => {
    setKrDrafts((prev) => prev.filter((kr) => kr.id !== id));
  };

  const validate = (): string | null => {
    if (title.trim().length < 2) return "Objective title must be at least 2 characters.";
    for (const kr of krDrafts) {
      if (kr.title.trim().length < 2) return `Key result "${kr.title || "(empty)"}" needs a title (min 2 chars).`;
      if (!kr.unit) return `Key result "${kr.title}" needs a unit.`;
      if (!kr.target || isNaN(Number(kr.target))) return `Key result "${kr.title}" needs a valid target number.`;
      if (parentLink?.required && !kr.parent) return parentLink.missing(kr.title);
    }
    return null;
  };

  const handleSubmit = async () => {
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }

    setIsSubmitting(true);
    try {
      // 1. Create objective
      const objRes = await apiRequest("POST", `/api/workspaces/${workspaceId}/plans/${planId}/objectives`, {
        title: title.trim(),
        description: description.trim() || undefined,
      });
      if (!objRes.ok) {
        const errData = await objRes.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to create objective");
      }
      const { objective } = (await objRes.json()).data;

      // 2. Create each KR sequentially, then link it to what it contributes to, if picked
      for (const kr of krDrafts) {
        const krRes = await apiRequest(
          "POST",
          `/api/workspaces/${workspaceId}/plans/${planId}/objectives/${objective.id}/key-results`,
          {
            title: kr.title.trim(),
            unit: kr.unit,
            baseline: Number(kr.baseline) || 0,
            target: Number(kr.target),
            ownerId: user?.id,
          }
        );
        if (!krRes.ok) {
          const errData = await krRes.json().catch(() => ({}));
          throw new Error(errData.error || `Failed to create key result "${kr.title}"`);
        }
        const krData = (await krRes.json()).data;

        if (parentLink && kr.parent && krData?.keyResult?.id) await parentLink.link(krData.keyResult.id, kr.parent);
      }

      // 3. Invalidate queries to refresh data
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });

      posthog.capture("objective_created", { title: title.trim() });
      toast.success("Objective created successfully");
      resetForm();
      onClose();
    } catch (err: any) {
      toast.error(err.message || "Something went wrong");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) { resetForm(); onClose(); } }}>
      <DialogContent className="sm:max-w-[640px] bg-card border-border text-foreground p-0 gap-0 overflow-hidden">
        <DialogHeader className="p-6 border-b border-border">
          <DialogTitle className="text-xl font-medium">Add Objective</DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Create a new objective for <span className="text-foreground font-medium">{planName}</span>
          </p>
        </DialogHeader>

        <div className="p-6 space-y-6 max-h-[60vh] overflow-y-auto">
          {/* Objective Title */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Objective Title</label>
            <Input
              placeholder="e.g., Increase customer retention across all segments"
              className="bg-muted border-border text-foreground"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          {/* Description */}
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

          {/* Key Results */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Key Results</label>
              <span className="text-xs text-muted-foreground">{krDrafts.length} added</span>
            </div>

            {krDrafts.length === 0 && (
              <div className="text-center py-6 border border-dashed border-border rounded-lg">
                <p className="text-sm text-muted-foreground mb-3">No key results yet. Add measurable outcomes for this objective.</p>
                <Button variant="outline" size="sm" className="border-border text-muted-foreground gap-1.5" onClick={addKr}>
                  <Plus size={14} /> Add Key Result
                </Button>
              </div>
            )}

            {krDrafts.map((kr, idx) => (
              <div key={kr.id} className="p-4 bg-muted border border-border rounded-lg space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">KR {idx + 1}</span>
                  <button
                    onClick={() => removeKr(kr.id)}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground hover:text-(--drift) transition-colors"
                  >
                    <X size={14} />
                  </button>
                </div>
                <Input
                  placeholder="e.g., Reduce monthly churn rate"
                  className="bg-background border-border text-foreground"
                  value={kr.title}
                  onChange={(e) => updateKr(kr.id, "title", e.target.value)}
                />
                <div className="space-y-1">
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Unit <span className="text-(--drift)">*</span>
                  </label>
                  <Select
                    value={kr.unit || "count"}
                    onValueChange={(val) => updateKr(kr.id, "unit", val)}
                  >
                    <SelectTrigger className="bg-background border-border text-foreground">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-muted border-border">
                      <SelectItem value="count">Count (1, 2, 3...)</SelectItem>
                      <SelectItem value="%">Percentage (%)</SelectItem>
                      <SelectItem value="$">Currency ($)</SelectItem>
                      <SelectItem value="users">Users</SelectItem>
                      <SelectItem value="points">Points / Score</SelectItem>
                      <SelectItem value="days">Days</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex gap-3">
                  <div className="flex-1 space-y-1">
                    <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Baseline</label>
                    <Input
                      type="number"
                      placeholder="0"
                      className="bg-background border-border text-foreground"
                      value={kr.baseline}
                      onChange={(e) => updateKr(kr.id, "baseline", e.target.value)}
                    />
                  </div>
                  <div className="flex-1 space-y-1">
                    <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Target</label>
                    <Input
                      type="number"
                      placeholder="100"
                      className="bg-background border-border text-foreground"
                      value={kr.target}
                      onChange={(e) => updateKr(kr.id, "target", e.target.value)}
                    />
                  </div>
                </div>
                {parentLink && (
                  <parentLink.Field compact title={kr.title} value={kr.parent} onChange={(next) => updateKr(kr.id, "parent", next)} />
                )}
              </div>
            ))}

            {krDrafts.length > 0 && (
              <Button variant="ghost" size="sm" className="text-xs text-muted-foreground hover:text-foreground gap-1.5" onClick={addKr}>
                <Plus size={14} /> Add Key Result
              </Button>
            )}
          </div>
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3 bg-card">
          <Button variant="ghost" onClick={() => { resetForm(); onClose(); }} className="text-muted-foreground hover:text-foreground hover:bg-muted">
            Cancel
          </Button>
          <Button
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium px-8"
            onClick={handleSubmit}
            disabled={isSubmitting || title.trim().length < 2 || (!!parentLink?.required && krDrafts.some((kr) => !kr.parent))}
          >
            {isSubmitting && <Loader2 size={16} className="animate-spin mr-2" />}
            Create
          </Button>
        </div>
      </DialogContent>

    </Dialog>
  );
}
