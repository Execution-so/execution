import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useInitiative } from "@/hooks/use-api";
import { RailLabel } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { initiativeDetailCopy } from "@/lib/copy/initiativeDetail";

interface Props {
  workspaceId: string;
  initiativeId: string;
  onOpenAssigneePicker?: () => void;
}

const VISIBLE_LIMIT = 6;

function getInitials(name: string): string {
  return name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
}

export function InitiativeRailPeople({
  workspaceId,
  initiativeId,
  onOpenAssigneePicker,
}: Props) {
  const { data } = useInitiative(workspaceId, initiativeId);
  const [showAll, setShowAll] = useState(false);

  const owner = data?.owner;
  const assignees = data?.assignees ?? [];
  const visibleAssignees = showAll ? assignees : assignees.slice(0, VISIBLE_LIMIT);
  const overflow = assignees.length - VISIBLE_LIMIT;

  return (
    <div
      id="initiative-rail-people"
      className="rounded-lg p-4 space-y-3"
      style={{ background: tokens.bg.surface, border: `1px solid ${tokens.border.default}` }}
    >
      <RailLabel>{initiativeDetailCopy.sections.people}</RailLabel>

      {owner && (
        <div className="flex items-center gap-2">
          <Avatar className="w-7 h-7">
            <AvatarImage src={owner.avatarUrl ?? undefined} />
            <AvatarFallback className="text-xs">{getInitials(owner.fullName)}</AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <div style={{ fontSize: 13, color: tokens.fg[1] }}>{owner.fullName}</div>
            <div style={{ fontSize: 11, color: tokens.fg.muted }}>Owner</div>
          </div>
        </div>
      )}

      {assignees.length === 0 ? (
        <div style={{ fontSize: 12, color: tokens.fg.muted }}>
          {initiativeDetailCopy.empty.assignees}
        </div>
      ) : (
        <div className="space-y-2">
          {visibleAssignees.map((a) => (
            <div key={a.userId} className="flex items-center gap-2">
              <Avatar className="w-6 h-6">
                <AvatarImage src={a.avatarUrl ?? undefined} />
                <AvatarFallback className="text-[10px]">{getInitials(a.fullName)}</AvatarFallback>
              </Avatar>
              <div style={{ fontSize: 13, color: tokens.fg[2] }}>{a.fullName}</div>
            </div>
          ))}
          {!showAll && overflow > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              aria-label={`Show ${overflow} more assignees`}
              className="hover:underline"
              style={{
                fontSize: 12,
                color: tokens.accent.violetLight,
                background: "transparent",
                border: 0,
                padding: 0,
                cursor: "pointer",
              }}
            >
              +{overflow} more
            </button>
          )}
        </div>
      )}

      {onOpenAssigneePicker && (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={onOpenAssigneePicker}
          aria-label="Manage assignees"
        >
          Manage assignees
        </Button>
      )}
    </div>
  );
}
