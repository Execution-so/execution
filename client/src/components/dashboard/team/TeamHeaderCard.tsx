import { Users, Briefcase, Calendar, TrendingUp, ChevronDown } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { tokens } from "@/lib/design-tokens";
import type { TeamHeader } from "@/hooks/use-team-dashboard";

interface TeamSwitchItem {
  id: string;
  name: string;
  color: string | null;
  isDefault: boolean;
}

interface Props {
  team: TeamHeader;
  availableTeams: TeamSwitchItem[];
  onSwitchTeam: (teamId: string) => void;
}

export function TeamHeaderCard({ team, availableTeams, onSwitchTeam }: Props) {
  const [open, setOpen] = useState(false);

  const forecastText =
    team.forecastFinalPct === null ? "-" : `${team.forecastFinalPct}%`;
  const daysText =
    team.daysRemaining === null
      ? "No active plan"
      : team.daysRemaining === 0
      ? "Ended"
      : `${team.daysRemaining}d remaining`;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center font-semibold"
            style={{ background: team.color ?? tokens.accent.violet, color: tokens.bg.canvas }}
          >
            {team.name.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <button className="flex items-center gap-2 text-xl font-display font-medium text-foreground hover:text-muted-foreground transition-colors">
                  {team.name}
                  <ChevronDown className="w-4 h-4 text-muted-foreground" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-1 bg-popover border-border">
                <div className="text-xs text-muted-foreground px-3 py-2">Switch team</div>
                {availableTeams.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      onSwitchTeam(t.id);
                      setOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 text-sm text-muted-foreground hover:bg-muted rounded flex items-center gap-2"
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ background: t.color ?? tokens.accent.violet }}
                    />
                    {t.name}
                    {t.isDefault && (
                      <span className="text-[10px] text-muted-foreground ml-auto">default</span>
                    )}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <p className="text-sm text-muted-foreground">Team dashboard</p>
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat icon={<Users className="w-4 h-4" />} label="Members" value={team.memberCount.toString()} />
        <Stat icon={<Briefcase className="w-4 h-4" />} label="Active plans" value={team.planCount.toString()} />
        <Stat icon={<Calendar className="w-4 h-4" />} label="Time left" value={daysText} />
        <Stat icon={<TrendingUp className="w-4 h-4" />} label="Forecast" value={forecastText} />
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-lg font-medium text-foreground">{value}</div>
    </div>
  );
}
