import { Zap, ArrowRight, AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { StalledKRsDrawer } from "./StalledKRsDrawer";
import { DraftSyncAgendaDrawer } from "./DraftSyncAgendaDrawer";
import { BlockedInitiativesDrawer } from "./BlockedInitiativesDrawer";
import { CheckinComplianceDrawer } from "./CheckinComplianceDrawer";
import type { AccelerationPathway, StalledKR } from "@/hooks/use-api";

const iconMap = {
  stalled_krs: Zap,
  blocked_initiatives: AlertTriangle,
  low_checkin_compliance: CheckCircle2,
};

const colorMap = {
  high: {
    impact: "text-(--steady) bg-(--steady-tint) border-(--steady-rule)",
    border: "border-l-green-500",
    icon: "text-(--steady)",
  },
  medium: {
    impact: "text-(--caution) bg-(--caution-tint) border-(--caution-rule)",
    border: "border-l-blue-500",
    icon: "text-primary",
  },
  low: {
    impact: "text-muted-foreground bg-muted border-border",
    border: "border-l-purple-500",
    icon: "text-primary",
  },
};

interface AccelerationPathwaysCardProps {
  pathways: AccelerationPathway[];
  stalledKRs: StalledKR[];
  isLoading?: boolean;
}

export function AccelerationPathwaysCard({ pathways, stalledKRs, isLoading }: AccelerationPathwaysCardProps) {
  const [activeDrawer, setActiveDrawer] = useState<"stalled" | "agenda" | "blockers" | "compliance" | null>(null);
  const [activePathway, setActivePathway] = useState<AccelerationPathway | null>(null);

  const totalPotentialPoints = pathways.reduce((sum, p) => sum + p.estimatedPoints, 0);

  const handleStepClick = (pathway: AccelerationPathway, step: string) => {
    setActivePathway(pathway);
    if (step === "Review stalled KRs") setActiveDrawer("stalled");
    else if (step === "Draft sync agenda") setActiveDrawer("agenda");
    else if (step === "Review blockers") setActiveDrawer("blockers");
    else if (step === "Review compliance") setActiveDrawer("compliance");
  };

  const getSteps = (pathway: AccelerationPathway): string[] => {
    switch (pathway.type) {
      case "stalled_krs":
        return ["Review stalled KRs", "Draft sync agenda"];
      case "blocked_initiatives":
        return ["Review blockers"];
      case "low_checkin_compliance":
        return ["Review compliance"];
      default:
        return [];
    }
  };

  // Get stalled KRs for the active pathway's team
  const drawerStalledKRs = activePathway?.teamId
    ? stalledKRs.filter((kr) =>
        activePathway.relatedEntities.some((e) => e.id === kr.id)
      )
    : stalledKRs;

  return (
    <>
      <div className="bg-card border border-border rounded-2xl p-6 h-full flex flex-col">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-(--steady-tint) flex items-center justify-center text-(--steady)">
              <Zap size={16} className="fill-(--steady)" />
            </div>
            <div>
              <h3 className="font-medium text-foreground leading-tight">Acceleration Pathways</h3>
              <p className="text-xs text-muted-foreground">Actions to boost your velocity</p>
            </div>
          </div>
          {totalPotentialPoints > 0 && (
            <div className="px-3 py-1.5 bg-(--steady-tint) text-(--steady) text-sm font-bold rounded border border-(--steady-rule) flex items-center gap-1.5">
              <Zap size={12} className="fill-(--steady)" /> +{totalPotentialPoints} potential
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 size={24} className="animate-spin text-(--steady)" />
          </div>
        ) : pathways.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-muted-foreground flex-1">
            <CheckCircle2 size={32} className="mb-3 text-(--steady)" />
            <p className="text-sm font-medium text-muted-foreground">No acceleration pathways</p>
            <p className="text-xs mt-1">Everything looks good - keep up the momentum!</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pathways.map((pathway, i) => {
              const Icon = iconMap[pathway.type];
              const colors = colorMap[pathway.impact];
              const steps = getSteps(pathway);

              return (
                <div key={pathway.id} className={cn("bg-muted border border-border rounded-xl p-5 relative overflow-hidden group hover:border-border transition-colors border-l-4", colors.border)}>
                  {i === 0 && pathway.type === "stalled_krs" && (
                     <div className="absolute top-3 left-14 px-1.5 py-0.5 bg-foreground text-background text-[10px] font-bold uppercase rounded-sm flex items-center gap-1">
                        Ask Pace
                     </div>
                  )}

                  <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center gap-3">
                       <div className={cn("w-8 h-8 rounded-lg bg-muted flex items-center justify-center mt-1", colors.icon)}>
                          <Icon size={16} />
                       </div>
                       <div>
                          <h4 className="font-medium text-foreground">{pathway.title}</h4>
                          <p className="text-sm text-muted-foreground mt-0.5 max-w-sm">{pathway.description}</p>
                       </div>
                    </div>
                    <div className={cn("px-2 py-1 rounded text-[10px] font-bold uppercase border", colors.impact)}>
                      {pathway.impact} Impact
                    </div>
                  </div>

                  <div className="pl-11 mt-3">
                     <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-(--steady-tint) text-(--steady) text-xs font-bold rounded border border-(--steady-rule) mb-3">
                        <Zap size={10} className="fill-(--steady)" /> +{pathway.estimatedPoints} velocity points
                     </div>

                     {steps.length > 0 && (
                       <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
                          {steps.map((step, idx) => (
                             <div key={idx} className="flex items-center gap-2">
                                <button
                                  onClick={() => handleStepClick(pathway, step)}
                                  className="bg-muted border border-border px-2 py-1 rounded hover:bg-muted cursor-pointer transition-colors hover:text-foreground"
                                >
                                   {step}
                                </button>
                                {idx < steps.length - 1 && <ArrowRight size={10} className="text-muted-foreground" />}
                             </div>
                          ))}
                       </div>
                     )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <StalledKRsDrawer
        isOpen={activeDrawer === "stalled"}
        onClose={() => setActiveDrawer(null)}
        stalledKRs={drawerStalledKRs}
      />
      <DraftSyncAgendaDrawer
        isOpen={activeDrawer === "agenda"}
        onClose={() => setActiveDrawer(null)}
        stalledKRs={drawerStalledKRs}
        teamName={activePathway?.teamName ?? null}
      />
      <BlockedInitiativesDrawer
        isOpen={activeDrawer === "blockers"}
        onClose={() => setActiveDrawer(null)}
        blockedInitiatives={activePathway?.relatedEntities ?? []}
      />
      <CheckinComplianceDrawer
        isOpen={activeDrawer === "compliance"}
        onClose={() => setActiveDrawer(null)}
        stalledKRs={stalledKRs}
      />
    </>
  );
}
