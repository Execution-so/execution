import { formatDistanceToNowStrict } from "date-fns";
import { Link } from "wouter";
import {
  Target,
  CheckCircle2,
  AlertTriangle,
  FileText,
  GitCommit,
  MessageSquare,
  Activity,
} from "lucide-react";
import { useDensity } from "@/hooks/use-density";
import { hrefForEntity } from "@/lib/entity-href";
import { cn } from "@/lib/utils";
import type { ActivityItem } from "@/hooks/use-team-dashboard";

const ICON_BY_EVENT: Record<string, { icon: React.ReactNode; cls: string }> = {
  okr_created: { icon: <Target className="w-3.5 h-3.5" />, cls: "text-primary" },
  okr_achieved: { icon: <CheckCircle2 className="w-3.5 h-3.5" />, cls: "text-(--steady)" },
  okr_missed: { icon: <AlertTriangle className="w-3.5 h-3.5" />, cls: "text-(--drift)" },
  initiative_created: { icon: <Target className="w-3.5 h-3.5" />, cls: "text-primary" },
  initiative_completed: { icon: <CheckCircle2 className="w-3.5 h-3.5" />, cls: "text-(--steady)" },
  initiative_blocked: { icon: <AlertTriangle className="w-3.5 h-3.5" />, cls: "text-(--drift)" },
  checkin_submitted: { icon: <CheckCircle2 className="w-3.5 h-3.5" />, cls: "text-(--steady)" },
  checkin_missed: { icon: <AlertTriangle className="w-3.5 h-3.5" />, cls: "text-(--caution)" },
  document_uploaded: { icon: <FileText className="w-3.5 h-3.5" />, cls: "text-muted-foreground" },
  commit_pushed: { icon: <GitCommit className="w-3.5 h-3.5" />, cls: "text-muted-foreground" },
  decision_made: { icon: <MessageSquare className="w-3.5 h-3.5" />, cls: "text-primary" },
};

function summarize(e: ActivityItem): string {
  const payload = (e.payload ?? {}) as Record<string, any>;
  const title = payload.title ?? payload.name ?? payload.summary;
  const verb = e.eventType.replace(/_/g, " ");
  if (title) return `${verb}: ${title}`;
  return verb;
}

/** Where a row's entity links to. Decisions carry their plan id on the
 * event payload (no dedicated column on the wire type); key results don't. */
function activityHref(e: ActivityItem): string | null {
  const payload = (e.payload ?? {}) as Record<string, any>;
  return hrefForEntity(e.entityType, e.entityId, payload.planId ?? null);
}

interface Props {
  items: ActivityItem[];
}

export function RecentActivityCard({ items }: Props) {
  const density = useDensity();
  return (
    <div
      data-testid="recent-activity-card"
      className="rounded-lg border border-border bg-card"
      style={{ padding: density.cardPad }}
    >
      <h3 className="text-sm font-medium text-foreground mb-3">Recent activity</h3>

      {items.length === 0 ? (
        <div className="text-sm text-muted-foreground">
          No recent activity - check-ins and initiative updates will appear here.
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((e) => {
            const meta = ICON_BY_EVENT[e.eventType] ?? {
              icon: <Activity className="w-3.5 h-3.5" />,
              cls: "text-muted-foreground",
            };
            const href = activityHref(e);
            const rowClassName = "flex items-start gap-2 text-xs";
            const body = (
              <>
                <span className={`mt-0.5 ${meta.cls}`}>{meta.icon}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-foreground truncate">{summarize(e)}</div>
                  <div className="text-muted-foreground">
                    {e.userFullName ? `${e.userFullName} · ` : ""}
                    {formatDistanceToNowStrict(new Date(e.createdAt), { addSuffix: true })}
                  </div>
                </div>
              </>
            );
            return (
              <li key={e.id}>
                {href ? (
                  <Link href={href} asChild>
                    <a href={href} className={cn(rowClassName, "text-inherit no-underline")}>
                      {body}
                    </a>
                  </Link>
                ) : (
                  <div className={rowClassName}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
