import { Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { assignableMembers, isAgentMember, useWorkspaceMembers } from "@/hooks/use-api";
import { settingsCopy } from "@/lib/copy/settings";
import type { AssigneeSummary } from "@/hooks/use-api";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string | null;
  value: AssigneeSummary[];
  onChange: (next: string[]) => void;
}

/**
 * Dialog-based assignee picker for the InitiativeDetail orchestrator.
 *
 * The original AssigneePicker is a Popover-with-Trigger pattern - fine when
 * anchored to a real visual element (e.g. a row in Initiatives.tsx). For the
 * detail page's centered modal flow, mounting the trigger in the middle of
 * the screen produced a two-step "click pill → click pill again to open"
 * UX with no animation. This component sidesteps that by rendering the
 * member-selection Command list directly inside a Radix Dialog, which gives
 * native open/close animation, focus trap, and Esc-to-dismiss.
 */
export function AssigneePickerDialog({
  open,
  onOpenChange,
  workspaceId,
  value,
  onChange,
}: Props) {
  const { data } = useWorkspaceMembers(workspaceId);
  // A removed agent stays on what it has and is offered for nothing new; agents are tagged.
  const members = assignableMembers(data?.members ?? [], value.map((a) => a.userId));
  const selectedIds = new Set(value.map((a) => a.userId));

  function toggle(userId: string) {
    const next = new Set(selectedIds);
    if (next.has(userId)) next.delete(userId);
    else next.add(userId);
    onChange(Array.from(next));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border text-foreground sm:max-w-md p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4">
          <DialogTitle>Assign people</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {value.length === 0
              ? "No one is assigned yet - pick anyone in the workspace."
              : `${value.length} ${value.length === 1 ? "person" : "people"} assigned. Toggle to add or remove.`}
          </DialogDescription>
        </DialogHeader>
        <Command className="bg-transparent">
          <CommandInput
            placeholder="Search members..."
            className="border-0 border-b border-border"
          />
          <CommandList className="max-h-72">
            <CommandEmpty>No members found.</CommandEmpty>
            <CommandGroup>
              {members.map((m) => {
                const isSelected = selectedIds.has(m.userId);
                return (
                  <CommandItem
                    key={m.userId}
                    value={`${m.fullName} ${m.email ?? ""}`}
                    onSelect={() => toggle(m.userId)}
                    className="cursor-pointer"
                  >
                    <Avatar className="h-6 w-6 mr-2">
                      {m.avatarUrl && <AvatarImage src={m.avatarUrl} />}
                      <AvatarFallback className="text-[10px]">
                        {m.fullName?.[0]?.toUpperCase() || "?"}
                      </AvatarFallback>
                    </Avatar>
                    <span className="flex-1 text-sm">{m.fullName}</span>
                    {isAgentMember(m) && <span className="stamp stamp-quiet mr-2">{settingsCopy.cards.agents.tag}</span>}
                    <Check
                      className={cn(
                        "h-4 w-4",
                        isSelected ? "opacity-100" : "opacity-0",
                      )}
                    />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
