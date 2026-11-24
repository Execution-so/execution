import { cn } from "@/lib/utils";
import { formatAssistantContent } from "@/components/pace/PaceChatMessages";
import { QuickChip } from "./QuickChip";

export interface BubbleChip {
  label: string;
  onClick?: () => void;
}

interface BubbleProps {
  who: "pace" | "user";
  t: string;
  time?: string;
  chips?: BubbleChip[];
  /** Render an animated "Pace is thinking" indicator instead of `t`. */
  typing?: boolean;
}

export function Bubble({ who, t, time, chips, typing }: BubbleProps) {
  const isPace = who === "pace";
  return (
    <div className="mb-4">
      <div className={cn("flex gap-3", isPace ? "justify-start" : "justify-end")}>
        <div className={cn("bub", isPace ? "bub-pace" : "bub-me whitespace-pre-wrap")}>
          {typing ? (
            <span role="status" aria-label="Pace is thinking" className="inline-flex gap-1.5 items-center py-0.5 px-0.5">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className="pace-thinking-dot w-1.5 h-1.5 rounded-full bg-(--ed-accent)"
                  style={{ animationDelay: `${i * 0.18}s` }}
                />
              ))}
            </span>
          ) : isPace ? (
            // The server joins Pace's acknowledgment and question with a blank
            // line; the chat renderer keeps that gap and strips the dashes the
            // prompt rule cannot. A user's text stays as typed.
            formatAssistantContent(t)
          ) : (
            t
          )}
          {time && isPace && <div className="mt-1.5 caption">{time}</div>}
        </div>
      </div>
      {isPace && chips && chips.length > 0 && (
        <div className="flex gap-2 flex-wrap mt-2.5">
          {chips.map((c, i) => (
            <QuickChip key={i} label={c.label} onClick={c.onClick} />
          ))}
        </div>
      )}
    </div>
  );
}
