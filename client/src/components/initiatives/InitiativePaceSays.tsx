import { Sparkles } from "lucide-react";
import { useInitiativePaceInsight } from "@/hooks/use-initiative-pace-insight";
import { usePace } from "@/layouts/AppLayout";
import { tokens } from "@/lib/design-tokens";

interface Props {
  workspaceId: string;
  initiativeId: string;
}

export function InitiativePaceSays({ workspaceId, initiativeId }: Props) {
  const { data: insight } = useInitiativePaceInsight(workspaceId, initiativeId);
  const { openChat } = usePace();

  if (!insight) return null;

  return (
    <div
      data-testid="initiative-pace-says"
      style={{
        padding: "10px 12px",
        background: tokens.bg.subtle,
        borderLeft: `2px solid ${tokens.accent.violetLight}`,
        borderRadius: 4,
        marginBottom: 16,
      }}
    >
      <div
        style={{
          font: '600 10.5px/1 "JetBrains Mono", monospace',
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: tokens.accent.violetLight,
          marginBottom: 4,
        }}
      >
        Pace says
      </div>
      <div style={{ font: "500 14px/1.4 Inter, system-ui", color: tokens.fg[2], marginBottom: 4 }}>
        {insight.title}
      </div>
      <div style={{ font: "400 13px/1.5 Inter, system-ui", color: tokens.fg[4] }}>{insight.body}</div>
      <button
        type="button"
        onClick={() => openChat(`About this initiative: ${insight.title}. ${insight.body}`)}
        className="mt-2 inline-flex items-center gap-1.5 text-xs"
        style={{
          padding: "6px 12px",
          background: "transparent",
          border: `1px solid ${tokens.accent.violet}`,
          borderRadius: 8,
          color: tokens.accent.violetLight,
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        <Sparkles size={12} />
        Ask Pace
      </button>
    </div>
  );
}
