import { useInitiative } from "@/hooks/use-api";
import { Pill, RailLabel } from "@/components/shared/Atoms";
import type { PillTone } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { initiativeDetailCopy } from "@/lib/copy/initiativeDetail";
import { krDetailCopy } from "@/lib/copy/krDetail";

const KR_STATUS_TONE: Record<string, PillTone> = {
  on_track: "green",
  at_risk: "amber",
  behind: "red",
  achieved: "green",
  not_started: "neutral",
};

interface Props {
  workspaceId: string;
  initiativeId: string;
}

export function InitiativeRailKr({ workspaceId, initiativeId }: Props) {
  const { data } = useInitiative(workspaceId, initiativeId);
  const kr = data?.kr;

  return (
    <div
      id="initiative-rail-kr"
      className="rounded-lg p-4"
      style={{ background: tokens.bg.surface, border: `1px solid ${tokens.border.default}` }}
    >
      <RailLabel>{initiativeDetailCopy.sections.kr}</RailLabel>
      {kr ? (
        <>
          <div className="font-medium mb-2" style={{ color: tokens.fg[1], fontSize: 14 }}>
            {kr.title}
          </div>
          <div className="flex items-center gap-2 mb-3">
            <Pill tone={KR_STATUS_TONE[kr.status] ?? "neutral"}>
              {kr.status.replace("_", " ")}
            </Pill>
            <span style={{ fontSize: 12, color: tokens.fg[4] }}>
              {/* Nobody measured it yet: no percent, never 0%. */}
              {kr.baseline == null || kr.currentValue == null
                ? krDetailCopy.empty.noBaseline
                : `${kr.progressPercent}% to target`}
            </span>
          </div>
          <div
            style={{
              height: 6,
              borderRadius: 3,
              background: tokens.bg.subtle,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${Math.min(100, kr.progressPercent)}%`,
                height: "100%",
                background: tokens.accent.violet,
              }}
            />
          </div>
        </>
      ) : (
        <div className="text-sm" style={{ color: tokens.fg[4] }}>
          {initiativeDetailCopy.empty.krLink}
        </div>
      )}
    </div>
  );
}
