import { useLocation } from "wouter";
import posthog from "posthog-js";
import { Target, Sparkles } from "lucide-react";
import { usePace } from "@/layouts/AppLayout";

interface Props {
  teamName: string;
}

export function TeamActivationHero({ teamName }: Props) {
  const [, navigate] = useLocation();
  const { openChat } = usePace();

  const handleCreate = () => {
    posthog.capture("activation_step_clicked", { step: "team_create_kr" });
    navigate("/plans");
  };

  const handleAskPace = () => {
    posthog.capture("activation_step_clicked", { step: "team_ask_pace" });
    openChat(`Draft 2-3 Key Results for the ${teamName} team`);
  };

  return (
    <section
      data-testid="team-activation-hero"
      className="rounded-2xl border border-(--ed-accent-rule) bg-gradient-to-br from-accent via-card to-card p-6"
    >
      <div className="mb-5">
        <h2 className="text-xl font-display font-medium text-foreground mb-1">
          {teamName} has no Key Results yet
        </h2>
        <p className="text-sm text-muted-foreground">
          Start with 1-2 KRs that measure what success looks like for this team this quarter.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <button
          onClick={handleCreate}
          className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground hover:border-border hover:bg-muted transition-colors"
        >
          <Target size={16} />
          Create a Key Result
        </button>
        <button
          onClick={handleAskPace}
          className="flex items-center justify-center gap-2 rounded-xl border border-(--ed-accent-rule) bg-accent px-4 py-3 text-sm font-medium text-primary hover:bg-accent transition-colors"
        >
          <Sparkles size={16} />
          Ask Pace to draft
        </button>
      </div>
    </section>
  );
}
