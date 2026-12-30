import { cn } from "@/lib/utils";
import { STEP_FOR_SCREEN, type Screen } from "../stepper";

/** The 4-step onboarding frame (spec 6a row 2 / 6c arc 2), shown on every screen. */
export const ONBOARDING_STEPS = ["Conversation", "Connect tools", "What Pace found", "First strategy"] as const;

export function StepStrip({ screen }: { screen: Screen }) {
  const current = STEP_FOR_SCREEN[screen];
  return (
    <ol className="grid grid-cols-2 sm:flex gap-1 sm:gap-2 px-2 sm:px-6 py-2" aria-label="Setup steps">
      {ONBOARDING_STEPS.map((s, i) => {
        const isCurrent = current === i + 1;
        return (
          <li
            key={s}
            className={cn("stamp max-sm:whitespace-normal max-sm:text-[10px]", isCurrent ? "stamp-accent" : "stamp-quiet")}
            aria-current={isCurrent ? "step" : undefined}
          >
            {String(i + 1).padStart(2, "0")} · {s}
          </li>
        );
      })}
    </ol>
  );
}
