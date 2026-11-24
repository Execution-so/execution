import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { tokens } from "@/lib/design-tokens";

const OPTIONS: Array<{ value: string; label: string }> = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Biweekly" },
  { value: "monthly", label: "Monthly" },
];

interface Props {
  workspaceId: string;
  cadence: string;
  canEdit: boolean;
  onSaved?: () => void;
}

/**
 * Workspace-level check-in reminder frequency. Drives both the proactive stale-check-in
 * insight and the reminder-email firing cadence. Admin-only; the per-user email/in-app
 * toggles live elsewhere in NotificationsPanel.
 */
export function CheckinCadenceControl({ workspaceId, cadence, canEdit, onSaved }: Props) {
  const mutation = useMutation({
    mutationFn: async (value: string) => {
      await apiRequest("PATCH", `/api/workspaces/${workspaceId}`, { defaultCheckinCadence: value });
    },
    onSuccess: () => {
      toast.success("Check-in reminder frequency updated");
      onSaved?.();
    },
    onError: () => toast.error("Couldn't update reminder frequency - try again"),
  });

  return (
    <div className="flex items-center gap-3">
      <Select value={cadence} onValueChange={(v) => mutation.mutate(v)} disabled={!canEdit || mutation.isPending}>
        <SelectTrigger
          className="h-8 w-32 text-xs"
          aria-label="Reminder frequency"
          style={{ background: tokens.bg.surface, borderColor: tokens.border.default, color: tokens.fg[3] }}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!canEdit && (
        <span style={{ font: `400 11px/1.4 ${tokens.font.sans}`, color: tokens.fg[4] }}>
          Only admins can change this
        </span>
      )}
    </div>
  );
}
