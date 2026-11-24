import { PaceOrb } from "@/components/pace/PaceOrb";
import { planWindowMonths } from "@shared/onboarding";

interface DraftHeaderProps {
  objectiveCount: number;
  keyResultCount: number;
  initiativeCount: number;
  timePeriodStart: string; // ISO YYYY-MM-DD
  timePeriodEnd: string;   // ISO YYYY-MM-DD
  elapsedSeconds: number;
  teamName?: string | null;
}

function periodLabel(startISO: string, endISO: string): string {
  const startYear = new Date(startISO).getFullYear();
  const endYear = new Date(endISO).getFullYear();
  const months = planWindowMonths(startISO, endISO);
  return startYear === endYear
    ? `${months} months · ${startYear}`
    : `${months} months · ${startYear} → ${endYear}`;
}

export function DraftHeader({
  objectiveCount,
  keyResultCount,
  initiativeCount,
  timePeriodStart,
  timePeriodEnd,
  elapsedSeconds,
  teamName,
}: DraftHeaderProps) {
  return (
    <div className="flex flex-col items-center text-center mb-5">
      <PaceOrb size={56} state="success" />
      <div className="flex items-center gap-2.5 mt-3.5 flex-wrap justify-center">
        <Chip tone="stamp-caution" testId="draft-chip">
          Draft · not yet saved
        </Chip>
        <Chip tone="stamp-accent" testId="period-chip">
          {periodLabel(timePeriodStart, timePeriodEnd)}
        </Chip>
        <Chip tone="stamp-steady" testId="drafted-in-chip">
          Drafted in {elapsedSeconds}s
        </Chip>
        {teamName ? (
          <Chip tone="stamp-steady" testId="team-chip">
            {teamName} &middot; you&apos;re lead
          </Chip>
        ) : null}
      </div>
      <p className="eyebrow mt-4">Draft</p>
      <h1 id="onboarding-success-headline" className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
        Review your first <em>strategy</em>.
      </h1>
      <p className="text-(--ink-2) max-w-(--measure) mt-2">
        {initiativeCount > 0 ? (
          <>
            Pace drafted {objectiveCount} {objectiveCount === 1 ? "objective" : "objectives"},{" "}
            {keyResultCount} key results, and {initiativeCount} initiatives. Nothing&apos;s
            committed yet, read it, refine it, then save.
          </>
        ) : (
          <>
            Pace drafted {objectiveCount} {objectiveCount === 1 ? "objective" : "objectives"} and{" "}
            {keyResultCount} key results. Nothing&apos;s committed yet, read it, refine it, then
            save.
          </>
        )}
      </p>
    </div>
  );
}

interface ChipProps {
  tone: "stamp-caution" | "stamp-accent" | "stamp-steady";
  children: React.ReactNode;
  testId?: string;
}
function Chip({ tone, children, testId }: ChipProps) {
  return (
    <span data-testid={testId} className={`stamp ${tone}`}>
      {children}
    </span>
  );
}
