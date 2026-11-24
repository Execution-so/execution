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
import { Loader2, AlertTriangle } from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import { toast } from "sonner";
import { useUpdatePlan, type Plan } from "@/hooks/use-api";

const planStatusOptions = [
  { value: "draft", label: "Draft" },
  { value: "active", label: "Active" },
  { value: "on_track", label: "On Track" },
  { value: "at_risk", label: "At Risk" },
  { value: "completed", label: "Completed" },
  { value: "archived", label: "Archived" },
];

interface EditPlanModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  plan: Plan;
  allPlans: Plan[];
}

export function EditPlanModal({ isOpen, onClose, workspaceId, plan, allPlans }: EditPlanModalProps) {
  const [name, setName] = useState(plan.name);
  const [description, setDescription] = useState(plan.description || "");
  const [status, setStatus] = useState(plan.status || "draft");
  const [startDate, setStartDate] = useState(plan.timePeriodStart?.split("T")[0] || "");
  const [endDate, setEndDate] = useState(plan.timePeriodEnd?.split("T")[0] || "");

  const updatePlan = useUpdatePlan(workspaceId, plan.id);

  useEffect(() => {
    if (isOpen) {
      setName(plan.name);
      setDescription(plan.description || "");
      setStatus(plan.status || "draft");
      setStartDate(plan.timePeriodStart?.split("T")[0] || "");
      setEndDate(plan.timePeriodEnd?.split("T")[0] || "");
    }
  }, [isOpen, plan]);

  const overlappingPlans = useMemo(() => {
    if (!plan.teamId || !startDate || !endDate) return [];
    return allPlans.filter(p =>
      p.id !== plan.id &&
      p.teamId === plan.teamId &&
      p.timePeriodStart &&
      p.timePeriodEnd &&
      p.timePeriodStart.split("T")[0] <= endDate &&
      p.timePeriodEnd.split("T")[0] >= startDate
    );
  }, [allPlans, plan.id, plan.teamId, startDate, endDate]);

  const isEndBeforeStart = startDate && endDate && endDate < startDate;

  const handleSubmit = () => {
    if (name.trim().length < 2) {
      toast.error("Plan name must be at least 2 characters.");
      return;
    }
    if (isEndBeforeStart) {
      toast.error("End date cannot be before start date.");
      return;
    }

    updatePlan.mutate(
      {
        name: name.trim(),
        description: description.trim() || null,
        status,
        timePeriodStart: startDate || undefined,
        timePeriodEnd: endDate || undefined,
      } as Partial<Plan>,
      {
        onSuccess: () => {
          toast.success("Plan updated");
          onClose();
        },
        onError: (err: Error) => {
          toast.error(err.message || "Failed to update plan");
        },
      }
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[540px] bg-card border-border text-foreground p-0 gap-0 overflow-hidden">
        <DialogHeader className="p-6 border-b border-border">
          <DialogTitle className="text-xl font-medium">Edit Plan</DialogTitle>
        </DialogHeader>

        <div className="p-6 space-y-6">
          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Name</label>
            <Input
              placeholder="Plan name"
              className="bg-muted border-border text-foreground"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Description <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              placeholder="Describe the goals and focus of this plan..."
              className="bg-muted border-border text-foreground resize-none min-h-[80px]"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Status</label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="bg-muted border-border text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-muted border-border">
                {planStatusOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Start Date</label>
              <Input
                type="date"
                className="bg-muted border-border text-foreground"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">End Date</label>
              <Input
                type="date"
                className="bg-muted border-border text-foreground"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          {isEndBeforeStart && (
            <p className="text-xs text-(--drift)">End date cannot be before start date.</p>
          )}

          {overlappingPlans.length > 0 && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-(--caution-tint) border border-(--caution-rule)">
              <AlertTriangle size={16} className="text-(--caution) shrink-0 mt-0.5" />
              <div className="text-xs text-(--caution)">
                This plan overlaps with{" "}
                <span className="font-semibold text-(--caution)">
                  {overlappingPlans.map(p => p.name).join(", ")}
                </span>
                . We recommend one plan per quarter per team to maintain focus.
              </div>
            </div>
          )}
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3 bg-card">
          <Button variant="ghost" onClick={onClose} className="text-muted-foreground hover:text-foreground hover:bg-muted">
            Cancel
          </Button>
          <Button
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium px-8"
            onClick={handleSubmit}
            disabled={updatePlan.isPending || name.trim().length < 2 || !!isEndBeforeStart}
          >
            {updatePlan.isPending && <Loader2 size={16} className="animate-spin mr-2" />}
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
