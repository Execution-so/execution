import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useDashboardPrefs, useUpdateDashboardPrefs } from "@/hooks/use-dashboard-prefs";
import { ATTENTION_SLOT_REGISTRY, availableSlotKeys, parseSlotPref } from "@/components/dashboard/attention-slot-registry";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AttentionSlotPicker({ open, onOpenChange }: Props) {
  const { dashboardAttentionSlots } = useDashboardPrefs();
  const { currentWorkspace } = useAuth();
  const features = currentWorkspace?.features;
  const update = useUpdateDashboardPrefs();

  const [selected, setSelected] = useState<string[]>(parseSlotPref(dashboardAttentionSlots, features));

  useEffect(() => {
    if (open) setSelected(parseSlotPref(dashboardAttentionSlots, features));
  }, [open, dashboardAttentionSlots, features]);

  const allKeys = availableSlotKeys(features);
  const canSave = selected.length === 4;

  function toggle(key: string) {
    setSelected((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      if (prev.length >= 4) return prev;
      return [...prev, key];
    });
  }

  function move(idx: number, dir: -1 | 1) {
    setSelected((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  }

  async function save() {
    if (!canSave) return;
    try {
      await update.mutateAsync({ dashboardAttentionSlots: selected.join(",") });
      toast.success("Attention slots updated");
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to update slots");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Customize attention slots</DialogTitle>
          <DialogDescription>
            Pick exactly 4. Selected order is the order shown in the strip.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Selected ({selected.length}/4)</p>
          {selected.map((key, idx) => {
            const def = ATTENTION_SLOT_REGISTRY[key];
            const Icon = def.icon;
            return (
              <div key={key} className="flex items-center gap-2 rounded border border-border p-2">
                <Icon className="h-4 w-4" />
                <span className="flex-1 text-sm">{def.label}</span>
                <Button variant="ghost" size="icon" onClick={() => move(idx, -1)} disabled={idx === 0}>
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => move(idx, 1)}
                  disabled={idx === selected.length - 1}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" onClick={() => toggle(key)}>
                  Remove
                </Button>
              </div>
            );
          })}

          <p className="text-xs text-muted-foreground pt-2">All options</p>
          {allKeys.map((key) => {
            const def = ATTENTION_SLOT_REGISTRY[key];
            const Icon = def.icon;
            const checked = selected.includes(key);
            return (
              <label
                key={key}
                className="flex items-center gap-2 rounded p-2 hover:bg-muted cursor-pointer"
              >
                <Checkbox checked={checked} onCheckedChange={() => toggle(key)} />
                <Icon className="h-4 w-4" />
                <span className="text-sm">{def.label}</span>
              </label>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave || update.isPending}>
            {update.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
