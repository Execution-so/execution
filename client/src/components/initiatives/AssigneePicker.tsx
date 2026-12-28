import { useState } from "react";
import { Check, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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

interface AssigneePickerProps {
  workspaceId: string | null;
  value: AssigneeSummary[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
  triggerClassName?: string;
}

export function AssigneePicker({
  workspaceId,
  value,
  onChange,
  disabled,
  placeholder = "Add assignees...",
  triggerClassName,
}: AssigneePickerProps) {
  const [open, setOpen] = useState(false);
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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className={cn("w-full justify-start", triggerClassName)}
        >
          <Users className="h-3.5 w-3.5 mr-2" />
          {value.length === 0 ? (
            <span className="text-muted-foreground">{placeholder}</span>
          ) : (
            <span>
              {value.length} {value.length === 1 ? "assignee" : "assignees"}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search members..." />
          <CommandList>
            <CommandEmpty>No members found.</CommandEmpty>
            <CommandGroup>
              {members.map((m) => {
                const isSelected = selectedIds.has(m.userId);
                return (
                  <CommandItem
                    key={m.userId}
                    value={`${m.fullName} ${m.email ?? ""}`}
                    onSelect={() => toggle(m.userId)}
                  >
                    <Avatar className="h-5 w-5 mr-2">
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
                        isSelected ? "opacity-100" : "opacity-0"
                      )}
                    />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
