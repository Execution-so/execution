/**
 * Dashboard card - top N overdue active initiatives.
 *
 * Plan-vs-reality signal for leadership: surfaces initiatives whose
 * endDate has passed without the row being marked completed/cancelled.
 * Lives separately from the Drift Radar composite - drift tracks
 * engagement, overdue tracks deadlines.
 */

import { Link } from "wouter";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import {
  useOverdueInitiatives,
  type OverdueInitiativeItem,
} from "@/hooks/use-api";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { tokens } from "@/lib/design-tokens";

function getInitials(name: string | null): string {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function severityToneFor(daysOverdue: number) {
  // Mirror the visual tone scale used by the Hero overdue chip + drift pill.
  // 1-7 days: amber (recent slip, still recoverable). 8+ days: red (sustained).
  if (daysOverdue >= 8) {
    return {
      bg: `${tokens.status.error}1A`,
      fg: "rgb(248, 113, 113)",
      border: `${tokens.status.error}47`,
    };
  }
  return {
    bg: `${tokens.status.warning}1A`,
    fg: "rgb(252, 211, 77)",
    border: `${tokens.status.warning}47`,
  };
}

function OverdueRow({ item }: { item: OverdueInitiativeItem }) {
  const tone = severityToneFor(item.daysOverdue);
  return (
    <Link
      href={`/initiatives/${item.id}`}
      className="flex items-center gap-3 px-3 py-2.5 rounded-md hover:bg-muted transition-colors -mx-3"
    >
      <Avatar className="h-7 w-7 shrink-0">
        {item.ownerAvatarUrl && <AvatarImage src={item.ownerAvatarUrl} />}
        <AvatarFallback className="bg-muted text-foreground text-[10px]">
          {getInitials(item.ownerName)}
        </AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <div className="text-sm text-foreground truncate">{item.title}</div>
        <div className="text-xs text-muted-foreground truncate">
          {item.ownerName ?? "No owner"}
        </div>
      </div>
      <span
        className="shrink-0 text-xs font-medium px-2 py-1 rounded"
        style={{
          background: tone.bg,
          color: tone.fg,
          border: `1px solid ${tone.border}`,
        }}
      >
        {item.daysOverdue} {item.daysOverdue === 1 ? "day" : "days"} late
      </span>
    </Link>
  );
}

export function OverdueInitiativesCard() {
  const { currentWorkspace } = useAuth();
  const { data, isLoading } = useOverdueInitiatives(currentWorkspace?.id ?? null);

  const count = data?.count ?? 0;
  const items = data?.items ?? [];
  const hidden = count - items.length;

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium text-foreground">Overdue initiatives</h3>
          {count > 0 && (
            <span
              className="text-xs font-medium px-1.5 py-0.5 rounded"
              style={{
                background: `${tokens.status.error}1A`,
                color: "rgb(248, 113, 113)",
                border: `1px solid ${tokens.status.error}47`,
              }}
              data-testid="overdue-count-badge"
            >
              {count}
            </span>
          )}
        </div>
        {count > 0 && (
          <Link
            href="/initiatives?filter=overdue"
            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            View all →
          </Link>
        )}
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading…</div>
      ) : count === 0 ? (
        <div className="flex items-start gap-2 text-sm text-muted-foreground">
          <CheckCircle2 size={16} className="text-(--steady) shrink-0 mt-0.5" />
          <span>No overdue initiatives. Everything is tracking to plan.</span>
        </div>
      ) : (
        <div className="space-y-1">
          <div className="flex items-start gap-2 text-xs text-muted-foreground mb-2">
            <AlertTriangle size={14} className="text-(--caution) shrink-0 mt-0.5" />
            <span>
              Active initiatives past their end date. Either close them out, replan
              the date, or get someone re-engaged.
            </span>
          </div>
          {items.map((item) => (
            <OverdueRow key={item.id} item={item} />
          ))}
          {hidden > 0 && (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              + {hidden} more not shown.{" "}
              <Link
                href="/initiatives?filter=overdue"
                className="text-primary hover:text-primary"
              >
                View all
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
