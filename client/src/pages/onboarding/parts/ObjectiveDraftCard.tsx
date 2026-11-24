import type { OnboardingDraftObjective } from "@shared/onboarding";
import { KrDraftRow } from "./KrDraftRow";

interface ObjectiveDraftCardProps {
  objective: OnboardingDraftObjective;
  initiativeCount: number;
  /** 0-indexed position - kept for prop-compat with callers; no longer drives a colour tone. */
  index: number;
  /** Override card opacity (used by the 5th-objective stretch treatment). */
  opacity?: number;
}

export function ObjectiveDraftCard({ objective, initiativeCount, index, opacity = 1 }: ObjectiveDraftCardProps) {
  const id = `O${index + 1}`;

  return (
    <div className="objcard flex flex-col min-w-0" style={{ opacity }} data-testid="objective-draft-card">
      <div className="flex items-center gap-2.5 mb-2.5">
        <span className="stamp stamp-accent">{id}</span>
        <span className="flex-1" />
        <span className="eyebrow">
          {objective.keyResults.length} KRs{initiativeCount > 0 ? ` · ${initiativeCount} init` : ""}
        </span>
      </div>
      <p className="font-semibold text-(length:--step-0) mb-1.5">{objective.title}</p>
      <p className="caption">{objective.description}</p>
      <div className="mt-2">
        {objective.keyResults.map((k) => (
          <KrDraftRow key={k.id} kr={k} auto={false} />
        ))}
      </div>
    </div>
  );
}
