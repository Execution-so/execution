import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  useInitiativeActivity,
  type InitiativeActivityEvent,
} from "@/hooks/use-initiative-activity";
import { tokens } from "@/lib/design-tokens";

interface Props {
  workspaceId: string;
  initiativeId: string;
}

function eventLabel(event: InitiativeActivityEvent): string {
  const meta = event.metadata as Record<string, unknown> | null;
  switch (event.eventType) {
    case "status_changed":
      return `changed status to ${(meta?.to as string | undefined) ?? "?"}`;
    case "assignee_added":
      return "added an assignee";
    case "assignee_removed":
      return "removed an assignee";
    case "kr_linked":
      return "linked a Key Result";
    case "kr_unlinked":
      return "unlinked a Key Result";
    case "comment_added":
      return "commented";
    case "integration_synced":
      return "synced from integration";
    case "created":
      return "created the initiative";
    default:
      return event.eventType;
  }
}

export function InitiativeActivityTimeline({ workspaceId, initiativeId }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { data } = useInitiativeActivity(workspaceId, expanded ? initiativeId : null);
  const events = data ?? [];

  return (
    <details
      open={expanded}
      onToggle={(e) => setExpanded((e.currentTarget as HTMLDetailsElement).open)}
      style={{ marginTop: 16 }}
    >
      <summary
        // Native <details>/<summary> doesn't expose the open/closed state to
        // screen readers - VoiceOver always reads the static text. Mirror the
        // state in the visible label AND in aria-label so it's announced
        // correctly. aria-expanded is intentionally omitted because Radix-style
        // expanded toggle isn't ARIA-defined for <summary>; aria-label + the
        // dynamic text covers it.
        aria-label={expanded ? "Hide activity" : "Show activity"}
        style={{
          cursor: "pointer",
          color: tokens.fg[4],
          font: '600 11px/1 "JetBrains Mono", monospace',
          letterSpacing: "0.12em",
          textTransform: "uppercase",
        }}
      >
        {expanded ? "Hide activity" : "Show activity"}
      </summary>
      <div className="mt-3 space-y-2">
        {events.slice(0, 10).map((event) => (
          <div
            key={event.id}
            data-testid="activity-row"
            className="flex items-center gap-3 text-sm"
            style={{ color: tokens.fg[3] }}
          >
            <span
              style={{
                font: '500 11px/1 "JetBrains Mono", monospace',
                color: tokens.fg[4],
                minWidth: 56,
              }}
            >
              {formatDistanceToNow(new Date(event.createdAt))}
            </span>
            <Avatar className="w-5 h-5">
              <AvatarImage src={event.actorAvatarUrl ?? undefined} />
              <AvatarFallback>{(event.actorName ?? "?")[0]}</AvatarFallback>
            </Avatar>
            <span>
              {event.actorName} {eventLabel(event)}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}
