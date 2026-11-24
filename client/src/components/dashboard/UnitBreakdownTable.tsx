import { ChevronRight, TrendingUp, Loader2, Users, Settings } from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import type { TeamBreakdownItem } from "@/hooks/use-api";

interface UnitBreakdownTableProps {
  teams: TeamBreakdownItem[];
  isLoading?: boolean;
  onTeamClick: (teamId: string) => void;
}

function getStatusFromScore(score: number, totalKRs: number): { label: string; color: string } {
  if (totalKRs === 0) return { label: "Inactive", color: "text-muted-foreground bg-muted border-border" };
  if (score > 75) return { label: "Full Speed", color: "text-(--steady) bg-(--steady-tint) border-(--steady-rule)" };
  if (score > 50) return { label: "Building Momentum", color: "text-(--steady) bg-(--steady-tint) border-(--steady-rule)" };
  if (score > 30) return { label: "Friction Detected", color: "text-(--caution) bg-(--caution-tint) border-(--caution-rule)" };
  return { label: "Stalled", color: "text-(--drift) bg-(--drift-tint) border-(--drift-rule)" };
}

function getBadgeColor(score: number): string {
  if (score > 75) return "bg-(--steady-tint) text-(--steady) border-(--steady-rule)";
  if (score > 50) return "bg-(--steady-tint) text-(--steady) border-(--steady-rule)";
  if (score > 30) return "bg-(--caution-tint) text-(--caution) border-(--caution-rule)";
  return "bg-(--drift-tint) text-(--drift) border-(--drift-rule)";
}

export function UnitBreakdownTable({ teams, isLoading, onTeamClick }: UnitBreakdownTableProps) {
  return (
    <div className="bg-card border border-border rounded-2xl p-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center text-primary">
            <Users size={16} />
          </div>
          <h3 className="font-medium text-foreground">Team Breakdown</h3>
        </div>
        <div className="text-sm text-muted-foreground">{teams.length} team{teams.length !== 1 ? "s" : ""}</div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-primary" />
        </div>
      ) : teams.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
          <Users size={24} className="mb-2 opacity-30" />
          <p className="text-sm">No teams to display</p>
          <p className="text-xs mt-1 mb-3">Set up your teams to see breakdown data</p>
          <Link href="/settings?section=team-members">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary/20 transition-colors cursor-pointer">
              <Settings size={12} /> Set up teams
            </span>
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          {teams.map((team) => {
            const status = getStatusFromScore(team.velocityScore, team.totalKRs);
            const badgeColor = team.totalKRs === 0 ? "bg-muted text-muted-foreground border-border" : getBadgeColor(team.velocityScore);
            const changeType = team.velocityChangePercent > 0 ? "positive" : team.velocityChangePercent < 0 ? "negative" : "neutral";
            const changeStr = team.velocityChangePercent > 0
              ? `+${team.velocityChangePercent}%`
              : team.velocityChangePercent < 0
                ? `${team.velocityChangePercent}%`
                : "0%";

            return (
              <div
                key={team.id}
                onClick={() => onTeamClick(team.id)}
                className="flex items-center gap-3 p-3 rounded-lg hover:bg-muted transition-colors group cursor-pointer"
              >
                <div
                  className={cn("w-8 h-8 shrink-0 rounded flex items-center justify-center text-xs font-bold border", badgeColor)}
                  style={team.color ? { borderColor: team.color + "40", backgroundColor: team.color + "15", color: team.color } : undefined}
                >
                  {team.name[0]?.toUpperCase()}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground truncate flex-1 min-w-0">{team.name}</span>
                    <div className={cn("shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border font-medium whitespace-nowrap", status.color)}>
                      <span className={cn("w-1.5 h-1.5 rounded-full",
                        team.totalKRs === 0 ? "bg-muted-foreground" :
                        team.velocityScore > 75 ? "bg-(--steady)" :
                        team.velocityScore > 50 ? "bg-(--steady)" :
                        team.velocityScore > 30 ? "bg-(--caution)" : "bg-(--drift)"
                      )} />
                      {status.label}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-foreground font-mono">{team.velocityScore}</span>
                      <div className="w-12 h-1 bg-muted rounded-full overflow-hidden">
                        <div
                          className={cn("h-full rounded-full",
                            team.velocityScore > 75 ? "bg-(--steady)" :
                            team.velocityScore > 50 ? "bg-(--caution)" : "bg-(--drift)"
                          )}
                          style={{ width: `${Math.min(100, team.velocityScore)}%` }}
                        />
                      </div>
                    </div>

                    {changeType !== "neutral" && (
                      <span className={cn("flex items-center shrink-0",
                        changeType === "positive" ? "text-(--steady)" : "text-(--drift)"
                      )}>
                        <TrendingUp size={10} className={cn("mr-0.5", changeType === "negative" && "rotate-180")} />
                        {changeStr}
                      </span>
                    )}

                    <span className="ml-auto font-mono whitespace-nowrap">{team.achievedKRs}/{team.totalKRs} KRs</span>
                  </div>
                </div>

                <ChevronRight size={14} className="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground" />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
