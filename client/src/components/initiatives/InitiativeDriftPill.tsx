import { format } from "date-fns";
import { Activity } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { tokens } from "@/lib/design-tokens";
import {
  useInitiativeDriftFinding,
  type DriftFinding,
  type DriftBreakdown,
  isCsBreakdown,
} from "@/hooks/use-drift-radar";

interface Props {
  workspaceId: string;
  initiativeId: string;
}

const SIGNAL_LABELS: Record<keyof DriftBreakdown, string> = {
  execution: "Execution",
  momentum: "Momentum",
  goal: "Goal alignment",
  ownerEngagement: "Owner engagement",
  focus: "Focus",
  // effectiveWeights isn't a signal - type-level filler so the keyof works
  effectiveWeights: "",
} as const;

const SIGNAL_ORDER: Array<keyof DriftBreakdown> = [
  "execution",
  "momentum",
  "goal",
  "ownerEngagement",
  "focus",
];

function pillToneFor(severity: DriftFinding["severity"]) {
  if (severity === "high")
    return { bg: tokens.status.tonalBg.red, fg: tokens.status.errorLight, border: tokens.status.tonalBorder.red };
  if (severity === "medium")
    return { bg: tokens.status.tonalBg.amber, fg: tokens.status.warningLight, border: tokens.status.tonalBorder.amber };
  return { bg: tokens.bg.subtle, fg: tokens.fg[4], border: tokens.border.default };
}

function barColorFor(score: number) {
  if (score >= 70) return tokens.status.errorLight;
  if (score >= 40) return tokens.status.warningLight;
  return tokens.fg[4];
}

export function InitiativeDriftPill({ workspaceId, initiativeId }: Props) {
  const { data: finding } = useInitiativeDriftFinding(workspaceId, initiativeId);
  if (!finding) return null;

  const score = Math.round(Number(finding.driftScore));
  const tone = pillToneFor(finding.severity);
  // CS-signals chapter: customer_signal findings use CsDriftBreakdown (no 5-axis
  // fields). Guard here so the pill renders gracefully; Tasks 13/15 will add
  // CS-specific rendering. For now, breakdown is null for CS findings.
  const breakdown = isCsBreakdown(finding.signalBreakdown)
    ? null
    : (finding.signalBreakdown as DriftBreakdown);
  const isSnoozed = finding.status === "snoozed";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          data-testid="initiative-drift-pill"
          type="button"
          aria-label={`Drift score ${score} of 100. Open breakdown.`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "4px 10px",
            background: tone.bg,
            border: `1px solid ${tone.border}`,
            borderRadius: 6,
            color: tone.fg,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          <Activity size={12} />
          {isSnoozed ? "Drifting (snoozed) · " : "Drifting · "}
          {score}
          /100
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[320px] p-0 bg-popover border-border text-popover-foreground"
      >
        <div className="px-4 pt-4 pb-3 border-b border-border">
          <div
            className="text-[10px] font-bold uppercase tracking-widest mb-1"
            style={{ color: tokens.fg.muted }}
          >
            Drift breakdown
          </div>
          <div style={{ font: "600 18px/1.2 Inter, system-ui", color: tone.fg }}>
            {score}
            <span className="text-sm font-normal" style={{ color: tokens.fg[4] }}>
              {" "}/ 100
            </span>
          </div>
          <p className="mt-2 text-xs" style={{ color: tokens.fg[3], lineHeight: 1.5 }}>
            {finding.claim}
          </p>
        </div>

        <div className="px-4 py-3 space-y-2">
          {breakdown && SIGNAL_ORDER.map((key) => {
            const raw = breakdown[key];
            if (typeof raw !== "number") return null;
            const value = Math.round(raw);
            const label = SIGNAL_LABELS[key];
            return (
              <div key={key}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs" style={{ color: tokens.fg[3] }}>
                    {label}
                  </span>
                  <span
                    className="text-xs"
                    style={{ color: tokens.fg[4], fontVariantNumeric: "tabular-nums" }}
                  >
                    {value}
                  </span>
                </div>
                <div
                  style={{
                    height: 4,
                    borderRadius: 2,
                    background: tokens.bg.subtle,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(100, value)}%`,
                      height: "100%",
                      background: barColorFor(value),
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {finding.suggestedAction && (
          <div className="px-4 py-3 border-t border-border">
            <div
              className="text-[10px] font-bold uppercase tracking-widest mb-1"
              style={{ color: tokens.fg.muted }}
            >
              Suggested
            </div>
            <p className="text-xs" style={{ color: tokens.fg[3], lineHeight: 1.5 }}>
              {finding.suggestedAction}
            </p>
          </div>
        )}

        <div className="px-4 py-2.5 border-t border-border flex items-center justify-between">
          <span className="text-[11px]" style={{ color: tokens.fg.muted }}>
            Last computed {format(new Date(finding.computedAt), "MMM d, HH:mm")}
          </span>
          <a
            href="/drift-radar"
            className="text-xs hover:underline"
            style={{ color: tokens.accent.violetLight }}
          >
            View all →
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}
