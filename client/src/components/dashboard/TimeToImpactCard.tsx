import { Clock, GitMerge, Activity, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface TimeToImpactProps {
  timeToImpact: {
    checkinCompliancePercent: number;
    avgInitiativeCycleTimeDays: number | null;
  } | null;
  isLoading?: boolean;
}

export function TimeToImpactCard({ timeToImpact, isLoading }: TimeToImpactProps) {
  const metrics = [
    {
      icon: GitMerge,
      label: "Initiative → KR Impact",
      desc: "Median time from initiative completion to KR progress",
      value: "-",
      color: "text-primary",
      bg: "bg-accent",
    },
    {
      icon: Activity,
      label: "Execution → Velocity Lag",
      desc: "Time for execution updates to reflect in velocity",
      value: "-",
      color: "text-primary",
      bg: "bg-accent",
    },
    {
      icon: CheckCircle2,
      label: "Check-in Compliance",
      desc: "KRs with check-ins in the last 14 days",
      value: timeToImpact ? `${timeToImpact.checkinCompliancePercent}%` : "-",
      color: "text-(--steady)",
      bg: "bg-(--steady-tint)",
    },
    {
      icon: Clock,
      label: "Avg. Cycle Time",
      desc: "Average time to complete an initiative",
      value: timeToImpact?.avgInitiativeCycleTimeDays != null
        ? `${timeToImpact.avgInitiativeCycleTimeDays} days`
        : "N/A",
      color: "text-(--caution)",
      bg: "bg-(--caution-tint)",
    },
  ];

  return (
    <div className="bg-card border border-border rounded-2xl p-6">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-8 h-8 rounded-lg bg-(--caution-tint) flex items-center justify-center text-(--caution)">
          <Clock size={16} />
        </div>
        <div>
          <h3 className="font-medium text-foreground leading-tight">Time-to-Impact</h3>
          <p className="text-xs text-muted-foreground">Measuring execution speed</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-(--caution)" />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {metrics.map((metric, i) => (
            <div key={i} className="bg-muted border border-border rounded-xl p-5 flex flex-col hover:border-border transition-colors">
              <div className="flex justify-between items-start mb-4">
                <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center", metric.bg, metric.color)}>
                  <metric.icon size={16} />
                </div>
              </div>

              <div>
                <div className="text-2xl font-bold text-foreground mb-1 font-mono">{metric.value}</div>
                <div className="text-sm font-medium text-muted-foreground">{metric.label}</div>
                <div className="text-xs text-muted-foreground mt-1 leading-relaxed">{metric.desc}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
