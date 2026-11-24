import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  DropdownMenuGroup,
} from "@/components/ui/dropdown-menu";
import { Users, ChevronsUpDown, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { plansCopy } from "@/lib/copy/plans";

export function TeamSwitcher() {
  const { workspaceTeams, activeTeamId, setActiveTeamId } = useAuth();

  // Don't show if only one team and not admin
  if (workspaceTeams.length <= 1) {
    return null;
  }

  const activeTeam = workspaceTeams.find((t) => t.id === activeTeamId);

  // Sort: Company (isDefault) first, then others in existing order
  const sortedTeams = [...workspaceTeams].sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    return 0;
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="btn btn-line btn-sm min-w-0 max-w-64" aria-haspopup="menu">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: activeTeam?.color || "var(--ed-accent)" }}
            aria-hidden="true"
          />
          <span className="truncate max-sm:sr-only">{activeTeam ? activeTeam.name : plansCopy.filters.allTeams}</span>
          <ChevronsUpDown size={14} />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        className="w-52 bg-popover border-border text-popover-foreground"
        align="start"
      >
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Filter by Team
        </DropdownMenuLabel>

        <DropdownMenuGroup>
          <DropdownMenuItem
            className="focus:bg-muted cursor-pointer"
            onClick={() => setActiveTeamId(null)}
          >
            <Users size={12} className="mr-2 shrink-0 text-muted-foreground" />
            <span className="truncate flex-1">{plansCopy.filters.allTeams}</span>
            {activeTeamId === null && <Check size={14} className="ml-2 text-primary" />}
          </DropdownMenuItem>
          {sortedTeams.map((team) => (
            <DropdownMenuItem
              key={team.id}
              className="focus:bg-muted cursor-pointer"
              onClick={() => setActiveTeamId(team.id)}
            >
              <div
                className="w-3 h-3 rounded-full mr-2 shrink-0"
                style={{ backgroundColor: team.color || "var(--ed-accent)" }}
              />
              <span className="truncate flex-1">{team.name}</span>
              {activeTeamId === team.id && (
                <Check size={14} className="ml-2 text-primary" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
