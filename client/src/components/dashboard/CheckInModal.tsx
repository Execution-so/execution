import posthog from "posthog-js";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CalendarIcon, Loader2 } from "lucide-react";
import { useState, useEffect } from "react";
import { toast } from "sonner";

import { formatKrAmount } from "@/lib/format-metric";
import { useFormattedDate } from "@/hooks/use-formatted-date";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { formatKRValue, krValueLabel } from "@/lib/utils";
import { krDetailCopy } from "@/lib/copy/krDetail";
import type { KeyResult } from "@/hooks/use-api";

interface CheckInModalProps {
  isOpen: boolean;
  onClose: () => void;
  keyResult: KeyResult | null;
  workspaceId?: string | null;
  planId?: string | null;
}

const confidenceToStatus: Record<string, string> = {
  "on_track": "on_track",
  "at_risk": "at_risk",
  "behind": "behind",
};

export function CheckInModal({ isOpen, onClose, keyResult, workspaceId, planId }: CheckInModalProps) {
  const queryClient = useQueryClient();
  const formatDate = useFormattedDate();
  const [newValue, setNewValue] = useState("");
  const [status, setStatus] = useState("on_track");
  const [comment, setComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const unit = keyResult?.unit || "";
  const current = keyResult?.currentValue ?? keyResult?.baseline;
  const currentValue = krValueLabel(current, "");

  useEffect(() => {
    if (isOpen && keyResult) {
      setNewValue("");
      setStatus(keyResult.status === "not_started" ? "on_track" : keyResult.status);
      setComment("");
    }
  }, [isOpen, keyResult?.id]);

  const handleSubmit = async () => {
    if (!keyResult || !workspaceId || !planId) return;

    const numValue = Number(newValue);
    if (isNaN(numValue)) {
      toast.error("Please enter a valid number.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResult.id}/checkins`,
        {
          newValue: numValue,
          status: confidenceToStatus[status] || status,
          comment: comment.trim() || undefined,
        }
      );

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to create check-in");
      }

      // Invalidate all related queries
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });
      queryClient.invalidateQueries({
        queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResult.id}/checkins`],
      });

      posthog.capture("checkin_submitted", { keyResultTitle: keyResult.title });
      toast.success("Check-in created");
      onClose();
    } catch (err: any) {
      toast.error(err.message || "Something went wrong");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!keyResult) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[700px] bg-card border-border text-foreground p-0 gap-0 max-h-[90dvh] overflow-y-auto">
        <DialogHeader className="p-6 border-b border-border">
          <DialogTitle className="text-xl font-medium">{keyResult.title}</DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Current: {current == null ? krDetailCopy.empty.notMeasured : `${currentValue} ${unit}`} - Target: {formatKrAmount(keyResult.target, unit)}
          </p>
        </DialogHeader>

        <div className="p-6 space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Date</label>
              <div className="flex items-center gap-2 bg-muted border border-border rounded-md px-3 py-2 text-sm">
                <CalendarIcon size={16} className="text-muted-foreground" />
                {formatDate(new Date(), "d MMM yyyy")}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider" htmlFor="checkin-value">New Value</label>
              <div className="relative">
                <Input
                  id="checkin-value"
                  type="number"
                  placeholder={currentValue}
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  className="bg-muted border-border pr-12"
                />
                {unit && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">{unit}</span>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {keyResult.baseline == null
                  ? krDetailCopy.empty.firstCheckinSetsBaseline
                  : `Baseline: ${formatKRValue(keyResult.baseline)} ${unit}`}
              </div>
            </div>

            <div className="sm:col-span-2 min-w-0 space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Status</label>
              <Tabs value={status} onValueChange={setStatus} className="w-full">
                <TabsList className="grid w-full grid-cols-3 bg-muted h-auto p-1">
                  <TabsTrigger value="on_track" className="min-h-10 px-1 data-[state=active]:bg-(--steady) data-[state=active]:text-foreground text-xs">ON TRACK</TabsTrigger>
                  <TabsTrigger value="at_risk" className="min-h-10 px-1 data-[state=active]:bg-(--caution) data-[state=active]:text-foreground text-xs">AT RISK</TabsTrigger>
                  <TabsTrigger value="behind" className="min-h-10 px-1 data-[state=active]:bg-(--drift) data-[state=active]:text-foreground text-xs">BEHIND</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider" htmlFor="checkin-comment">
              Comment <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea id="checkin-comment"
              className="bg-muted border-border resize-none min-h-[120px] text-sm leading-relaxed"
              placeholder={"How did you get to where you are today?\nIs there anything you need to do differently?\nDo you have an ask for the team?"}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3 bg-card">
          <Button variant="ghost" onClick={onClose} className="text-muted-foreground hover:text-foreground hover:bg-muted">Cancel</Button>
          <Button
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium px-8"
            onClick={handleSubmit}
            disabled={isSubmitting || !newValue}
          >
            {isSubmitting && <Loader2 size={16} className="animate-spin mr-2" />}
            Create
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
