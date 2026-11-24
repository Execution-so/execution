import { ChevronRight, ChevronLeft, Sparkles } from "lucide-react";
import posthog from "posthog-js";
import { useForYou } from "@/hooks/use-for-you";
import { useForYouCollapse } from "@/hooks/use-for-you-collapse";
import { ForYouSection } from "./ForYouSection";
import { OverdueKRRow } from "./OverdueKRRow";
import { DueSoonKRRow } from "./DueSoonKRRow";
import { YourInitiativeRow } from "./YourInitiativeRow";
import { ApprovalRow } from "./ApprovalRow";
import { MentionRow } from "./MentionRow";
import { NudgeRow } from "./NudgeRow";

const SHOWN_LIMIT = 5;

export function ForYouRail() {
  const { data, isLoading } = useForYou();
  const { collapsed, toggle } = useForYouCollapse();

  const handleToggle = () => {
    posthog.capture("for_you_rail_collapsed", { collapsed: !collapsed });
    toggle();
  };

  if (collapsed) {
    return (
      <aside className="hidden lg:flex sticky top-20 w-12 h-[calc(100vh-6rem)] flex-col items-center gap-3 py-3 rounded-lg border border-border bg-card">
        <button
          onClick={handleToggle}
          aria-label="Expand For you rail"
          className="p-1 rounded hover:bg-muted text-muted-foreground"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <Sparkles className="w-4 h-4 text-muted-foreground" />
        <span
          className="text-xs text-muted-foreground font-medium"
          style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
        >
          For you
        </span>
        {data && data.totalUnread > 0 && (
          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/20 text-primary tabular-nums">
            {data.totalUnread}
          </span>
        )}
      </aside>
    );
  }

  return (
    <aside className="w-full lg:sticky lg:top-20 lg:w-[300px] shrink-0 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            For you
          </h2>
          <p className="text-[11px] text-muted-foreground">Across all teams</p>
        </div>
        <button
          onClick={handleToggle}
          aria-label="Collapse For you rail"
          className="p-1 rounded hover:bg-muted text-muted-foreground hidden lg:block"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {isLoading && (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-3 w-20 bg-muted rounded animate-pulse" />
              <div className="h-6 bg-muted rounded animate-pulse" />
              <div className="h-6 bg-muted rounded animate-pulse" />
            </div>
          ))}
        </div>
      )}

      {data && data.totalUnread === 0 && (
        <div className="py-6 text-center">
          <p className="text-sm text-muted-foreground">You're all caught up ✓</p>
        </div>
      )}

      {data && data.totalUnread > 0 && (
        <>
          <ForYouSection
            title="Overdue"
            count={data.overdue.count}
            shownCount={SHOWN_LIMIT}
            seeAllHref="/plans"
          >
            {data.overdue.items.map((i) => (
              <OverdueKRRow key={i.krId} item={i} />
            ))}
          </ForYouSection>

          <ForYouSection
            title="Needs your approval"
            count={data.needsApproval.count}
            shownCount={SHOWN_LIMIT}
            seeAllHref="/integrations?tab=agent-actions"
          >
            {data.needsApproval.items.map((i) => (
              <ApprovalRow key={i.id} item={i} />
            ))}
          </ForYouSection>

          <ForYouSection
            title="@Mentions"
            count={data.mentions.count}
            shownCount={SHOWN_LIMIT}
          >
            {data.mentions.items.map((i) => (
              <MentionRow key={i.id} item={i} />
            ))}
          </ForYouSection>

          <ForYouSection
            title="Check-ins due this week"
            count={data.dueSoon.count}
            shownCount={SHOWN_LIMIT}
            seeAllHref="/plans"
          >
            {data.dueSoon.items.map((i) => (
              <DueSoonKRRow key={i.krId} item={i} />
            ))}
          </ForYouSection>

          <ForYouSection
            title="Your initiatives"
            count={data.yourInitiatives.count}
            shownCount={SHOWN_LIMIT}
            seeAllHref="/initiatives"
          >
            {data.yourInitiatives.items.map((i) => (
              <YourInitiativeRow key={i.id} item={i} />
            ))}
          </ForYouSection>

          <ForYouSection
            title="Pace nudges"
            count={data.nudges.count}
            shownCount={SHOWN_LIMIT}
            seeAllHref="/pace"
          >
            {data.nudges.items.map((i) => (
              <NudgeRow key={i.id} item={i} />
            ))}
          </ForYouSection>
        </>
      )}
    </aside>
  );
}
