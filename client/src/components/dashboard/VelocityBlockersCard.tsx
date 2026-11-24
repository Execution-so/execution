import { AlertTriangle, Clock, ArrowRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Link } from "wouter";

interface BlockerItem {
  title: string;
  desc: string;
  meta: string;
  type: "risk" | "blocker";
}

interface VelocityBlockersCardProps {
  blockers: BlockerItem[];
  isLoading?: boolean;
}

export function VelocityBlockersCard({ blockers, isLoading }: VelocityBlockersCardProps) {
  const criticalCount = blockers.filter(b => b.type === "blocker").length;

  return (
    <div className="bg-card border border-border rounded-2xl p-6 h-full flex flex-col">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-(--drift-tint) flex items-center justify-center text-(--drift)">
            <AlertTriangle size={16} />
          </div>
          <h3 className="font-medium text-foreground">Velocity Blockers</h3>
        </div>
        {blockers.length > 0 && (
          <div className="px-2 py-1 bg-(--drift-tint) text-(--drift) text-xs font-bold rounded-full border border-(--drift-rule)">
            {criticalCount > 0 ? `${criticalCount} blocked` : `${blockers.length} at risk`}
          </div>
        )}
      </div>

      <div className="space-y-3 flex-1 overflow-y-auto pr-1 custom-scrollbar">
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 size={24} className="animate-spin text-(--drift)" />
          </div>
        ) : blockers.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
            <AlertTriangle size={24} className="mb-2 opacity-30" />
            <p className="text-sm">No blockers detected</p>
            <p className="text-xs mt-1">All systems running smoothly</p>
          </div>
        ) : (
          blockers.map((blocker, i) => {
            const isBlocker = blocker.type === "blocker";
            const color = isBlocker ? "text-(--drift)" : "text-(--caution)";
            const bg = isBlocker ? "bg-(--drift-tint)" : "bg-(--caution-tint)";
            const border = isBlocker ? "border-(--drift-rule)" : "border-(--caution-rule)";

            return (
              <div key={i} className={cn("p-4 rounded-xl border flex gap-4 group cursor-pointer hover:bg-muted transition-colors", bg, border)}>
                <div className={cn("mt-1", color)}>
                  <Clock size={18} />
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-medium text-foreground">{blocker.title}</h4>
                    <ArrowRight size={14} className="text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">{blocker.desc}</p>
                  <div className="mt-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
                    {blocker.meta}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="mt-4 text-center">
        <Link href="/blockers">
          <button className="text-sm text-primary hover:text-primary transition-colors flex items-center justify-center gap-1 w-full">
            View all blockers <ArrowRight size={12} />
          </button>
        </Link>
      </div>
    </div>
  );
}
