import { cn } from "@/lib/utils";
import { tokens } from "@/lib/design-tokens";

export type TrailLineState = "done" | "active" | "streaming" | "recent" | "drafting";

interface TrailLineProps {
  t: string;
  state: TrailLineState;
  delay: string;
}

export function TrailLine({ t, state, delay }: TrailLineProps) {
  const isActive = state === "active" || state === "streaming";
  const isStreaming = state === "streaming";
  const isDone = state === "done";
  const isDrafting = state === "drafting";
  return (
    <div className="row" style={{ animation: `trailIn 600ms ${delay} both ease-out` }}>
      {isDrafting ? (
        <span
          data-testid="trail-drafting-icon"
          aria-hidden="true"
          className="shrink-0 font-bold"
          style={{ color: tokens.status.warning, animation: "phasePulse 1.6s ease-in-out infinite" }}
        >
          ✶
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={cn("dot shrink-0", isDone ? "bg-(--steady)" : isActive ? "bg-(--ed-accent)" : "bg-(--rule-strong)")}
          style={isActive ? { animation: "phasePulse 1.6s ease-in-out infinite" } : undefined}
        />
      )}
      {/* Drafting keeps an explicit inline warning colour (semantic differentiation
          from the streaming/active violet - never confuse "drafting" with "thinking"). */}
      <span
        style={isDrafting ? { color: tokens.status.warning } : undefined}
        className={cn(
          "font-normal",
          isDrafting ? "font-medium" : isDone ? "text-(--ink-3) opacity-65" : isActive ? "text-(--ink-1) font-medium" : "text-(--ink-3)",
        )}
      >
        {t}
        {isStreaming && (
          <span
            data-testid="trail-caret"
            aria-hidden="true"
            className="inline-block w-1.5 h-3.5 -mb-0.5 ml-1 bg-(--ed-accent)"
            style={{ animation: "caret 1s steps(2) infinite" }}
          />
        )}
      </span>
    </div>
  );
}
