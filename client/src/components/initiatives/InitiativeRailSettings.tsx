import { useState } from "react";
import { toast } from "sonner";
import { useInitiative, useUpdateInitiative } from "@/hooks/use-api";
import { useTaskCount } from "@/hooks/use-tasks";
import { tasksCopy } from "@/lib/copy/tasks";
import { useAuth } from "@/context/AuthContext";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { RailLabel } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { initiativeDetailCopy } from "@/lib/copy/initiativeDetail";
import {
  initiativeStatusLabel,
  type InitiativeStatusEnum,
} from "@/lib/initiative-status-tone";

const STATUSES: InitiativeStatusEnum[] = [
  "not_started",
  "in_progress",
  "blocked",
  "completed",
  "cancelled",
];

interface Props {
  workspaceId: string;
  initiativeId: string;
}

export function InitiativeRailSettings({ workspaceId, initiativeId }: Props) {
  const { data } = useInitiative(workspaceId, initiativeId);
  const updateMutation = useUpdateInitiative(workspaceId, initiativeId);
  const initiative = data?.initiative;
  const canEdit = useAuth().currentWorkspace?.role !== "viewer";

  // Tasks drive progress unless the initiative syncs from an external tool (the server refuses a manual value).
  const taskN = useTaskCount({ initiativeId }).data ?? 0;
  const locked = taskN > 0 && !initiative?.externalLink;

  const [pendingBlocked, setPendingBlocked] = useState(false);
  const [blockerText, setBlockerText] = useState("");

  if (!initiative) return null;

  const onStatusChange = (next: string) => {
    const enumNext = next as InitiativeStatusEnum;
    if (enumNext === "blocked") {
      setPendingBlocked(true);
      setBlockerText((initiative as any).blockerReason ?? "");
      return;
    }
    setPendingBlocked(false);
    updateMutation.mutate(
      { status: enumNext } as Parameters<typeof updateMutation.mutate>[0],
      {
        onSuccess: () =>
          toast.success(`Status set to ${initiativeStatusLabel(enumNext)}`),
        onError: () => toast.error("Couldn't update status. [Retry]"),
      },
    );
  };

  const submitBlocked = () => {
    const trimmed = blockerText.trim();
    if (!trimmed) return;
    updateMutation.mutate(
      {
        status: "blocked",
        blockerReason: trimmed,
      } as Parameters<typeof updateMutation.mutate>[0],
      {
        onSuccess: () => {
          setPendingBlocked(false);
          toast.success("Status set to Blocked");
        },
        onError: () => toast.error("Couldn't update. [Retry]"),
      },
    );
  };

  return (
    <div
      className="rounded-lg p-4 space-y-3"
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
      }}
    >
      <RailLabel>{initiativeDetailCopy.sections.settings}</RailLabel>

      <div>
        <label
          className="text-xs block mb-1"
          style={{ color: tokens.fg[4] }}
        >
          Status
        </label>
        <Select value={initiative.status} onValueChange={onStatusChange}>
          <SelectTrigger aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {initiativeStatusLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {pendingBlocked && (
        <div
          className="p-3 rounded space-y-2"
          style={{
            background: tokens.bg.subtle,
            border: `1px solid ${tokens.border.default}`,
          }}
        >
          <label
            htmlFor="blocker-reason"
            className="text-xs block"
            style={{ color: tokens.fg[4] }}
          >
            {initiativeDetailCopy.blocker.label}
          </label>
          <Textarea
            id="blocker-reason"
            aria-label={initiativeDetailCopy.blocker.label}
            value={blockerText}
            onChange={(e) => setBlockerText(e.target.value)}
            maxLength={initiativeDetailCopy.blocker.maxLength}
            placeholder={initiativeDetailCopy.blocker.placeholder}
            rows={3}
          />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setPendingBlocked(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={submitBlocked}
              disabled={!blockerText.trim() || updateMutation.isPending}
            >
              Save
            </Button>
          </div>
        </div>
      )}

      <div>
        <label
          className="text-xs block mb-1"
          style={{ color: tokens.fg[4] }}
        >
          Due
        </label>
        <input
          type="date"
          aria-label="Due"
          value={initiative.endDate ? initiative.endDate.slice(0, 10) : ""}
          onChange={(e) =>
            updateMutation.mutate(
              { endDate: e.target.value } as Parameters<typeof updateMutation.mutate>[0],
            )
          }
          className="w-full rounded px-2 py-1.5"
          style={{
            background: tokens.bg.elevated,
            border: `1px solid ${tokens.border.default}`,
            color: tokens.fg[2],
          }}
        />
      </div>

      <div>
        <label htmlFor="initiative-progress" className="text-xs block mb-1" style={{ color: tokens.fg[4] }}>
          {tasksCopy.initiative.progress}
        </label>
        {canEdit || locked ? (
        <input
          id="initiative-progress"
          type="number"
          min={0}
          max={100}
          step={1}
          key={initiative.progressPercentage}
          defaultValue={Math.round(Number(initiative.progressPercentage ?? 0))}
          disabled={!canEdit || locked}
          aria-describedby={locked ? "initiative-progress-note" : undefined}
          onBlur={(e) => {
            const next = Number(e.target.value);
            if (e.target.value === "" || next === Math.round(Number(initiative.progressPercentage ?? 0))) return;
            if (!(next >= 0 && next <= 100)) {
              toast.error("Progress is a number from 0 to 100.");
              return;
            }
            updateMutation.mutate(
              { progressPercentage: next } as unknown as Parameters<typeof updateMutation.mutate>[0],
              { onError: () => toast.error("Couldn't update progress. [Retry]") },
            );
          }}
          className="w-full rounded px-2 py-1.5"
          style={{
            background: tokens.bg.elevated,
            border: `1px solid ${tokens.border.default}`,
            color: tokens.fg[2],
          }}
        />
        ) : (
          <span className="mono" style={{ color: tokens.fg[2] }}>
            {Math.round(Number(initiative.progressPercentage ?? 0))}
          </span>
        )}
        {locked && (
          <p id="initiative-progress-note" className="caption mt-1">
            {tasksCopy.initiative.lockedLead}
            <a href="#initiative-tasks" className="underline">
              {tasksCopy.initiative.tasksN(taskN)}
            </a>
            {tasksCopy.initiative.lockedTail}
          </p>
        )}
      </div>

      <div>
        <label
          htmlFor={canEdit ? "initiative-weight" : undefined}
          className="text-xs block mb-1"
          style={{ color: tokens.fg[4] }}
        >
          Weight
        </label>
        {canEdit ? (
          <input
            id="initiative-weight"
            type="number"
            min={0}
            max={9.99}
            step={0.01}
            // Keyed on the saved value so a refetch resets the field.
            key={initiative.weight}
            defaultValue={Number(initiative.weight ?? 1)}
            onBlur={(e) => {
              const next = Number(e.target.value);
              if (e.target.value === "" || next === Number(initiative.weight ?? 1)) return;
              if (!(next >= 0 && next <= 9.99)) {
                toast.error("Weight is a number from 0 to 9.99.");
                return;
              }
              updateMutation.mutate(
                { weight: next },
                { onError: () => toast.error("Couldn't update weight. [Retry]") },
              );
            }}
            className="w-full rounded px-2 py-1.5"
            style={{
              background: tokens.bg.elevated,
              border: `1px solid ${tokens.border.default}`,
              color: tokens.fg[2],
            }}
          />
        ) : (
          <span className="mono" style={{ color: tokens.fg[2] }}>
            {Number(initiative.weight ?? 1)}
          </span>
        )}
      </div>
    </div>
  );
}
