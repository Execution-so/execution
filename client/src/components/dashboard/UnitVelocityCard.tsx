import { ArrowUpRight, ArrowRight, ArrowDownRight, Loader2, Users, Settings } from "lucide-react";
import { Link } from "wouter";
import type { TeamBreakdownItem } from "@/hooks/use-api";

interface UnitVelocityCardProps {
  teams: TeamBreakdownItem[];
  isLoading?: boolean;
}

export function UnitVelocityCard({ teams, isLoading }: UnitVelocityCardProps) {
  return (
    <div className="flex flex-col gap-3 h-full">
      <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1 font-medium">Team Velocity</div>
      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-primary" />
        </div>
      ) : teams.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
          <Users size={24} className="mb-2 opacity-30" />
          <p className="text-sm">No teams yet</p>
          <p className="text-xs mt-1 mb-3">Create teams to see velocity</p>
          <Link href="/settings?section=team-members">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary/20 transition-colors cursor-pointer">
              <Settings size={12} /> Set up teams
            </span>
          </Link>
        </div>
      ) : (
        teams.map((team) => (
          <div
            key={team.id}
            className="bg-card border border-border rounded-xl p-4 flex items-center justify-between group hover:border-border transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              {team.color && (
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: team.color }}
                />
              )}
              <span className="text-muted-foreground font-medium">{team.name}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xl font-bold text-foreground font-mono">{team.velocityScore}</span>
              {team.velocityTrend === "up" && <ArrowUpRight size={14} className="text-(--steady)" />}
              {team.velocityTrend === "flat" && <ArrowRight size={14} className="text-muted-foreground" />}
              {team.velocityTrend === "down" && <ArrowDownRight size={14} className="text-(--drift)" />}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
