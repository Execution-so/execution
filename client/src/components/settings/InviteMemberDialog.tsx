import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { tokens } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";
import { PaceSays } from "@/components/pace/PaceSays";

export interface InviteMemberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: {
    email: string;
    role: string;
    teamAssignments: { teamId: string; role: string }[] | undefined;
  }) => void;
  teams: Array<{ id: string; name: string; color: string | null; isDefault: boolean }>;
  isPending: boolean;
  errorMessage: string | null;
  /** Only an owner may invite an admin; the server answers anyone else 403. */
  canInviteAdmin: boolean;
  /** Optional trigger button. If omitted, parent controls open via prop. */
  trigger?: React.ReactNode;
}

export function InviteMemberDialog({
  open, onOpenChange, onSubmit, teams, isPending, errorMessage, canInviteAdmin, trigger,
}: InviteMemberDialogProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [teamAssignments, setTeamAssignments] = useState<{ teamId: string; role: string }[]>([]);

  // Pre-select the default team with "editor" role when the dialog opens.
  // Code-review I1: split open/close effects so a parent's `teams` ref change
  // (React Query refetch, sibling mutation invalidation, etc.) doesn't reset the
  // user's in-progress selections. Pre-select fires only on transition into open.
  useEffect(() => {
    if (open) {
      const defaultTeam = teams.find((t) => t.isDefault);
      if (defaultTeam) setTeamAssignments([{ teamId: defaultTeam.id, role: "editor" }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed on `open` only; see I1
  }, [open]);

  // Reset all state when the dialog CLOSES (correct UX for one-off invite flow -
  // half-typed email shouldn't persist across cancel→reopen).
  useEffect(() => {
    if (!open) {
      setEmail("");
      setRole("editor");
      setTeamAssignments([]);
    }
  }, [open]);

  const toggleTeam = (teamId: string) => {
    setTeamAssignments((prev) => {
      const existing = prev.find((a) => a.teamId === teamId);
      if (existing) return prev.filter((a) => a.teamId !== teamId);
      return [...prev, { teamId, role: "editor" }];
    });
  };

  const updateTeamRole = (teamId: string, newRole: string) => {
    setTeamAssignments((prev) => prev.map((a) => (a.teamId === teamId ? { ...a, role: newRole } : a)));
  };

  const handleSubmit = () => {
    if (!email) return;
    onSubmit({ email, role, teamAssignments: teamAssignments.length > 0 ? teamAssignments : undefined });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className="max-w-[calc(100vw-32px)] max-h-[90vh] overflow-y-auto sm:max-w-md"
        style={{
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          color: tokens.fg[1],
        }}
      >
        <DialogHeader>
          <DialogTitle>Invite a teammate</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="invite-email">Email address</Label>
            <Input
              id="invite-email"
              placeholder="colleague@company.com"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
              style={{ background: tokens.bg.subtle, borderColor: tokens.border.default, color: tokens.fg[2] }}
            />
          </div>

          <div className="space-y-2">
            <Label>Workspace role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger
                aria-label="Workspace role"
                style={{ background: tokens.bg.subtle, borderColor: tokens.border.default, color: tokens.fg[2] }}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {canInviteAdmin && <SelectItem value="admin">Admin</SelectItem>}
                <SelectItem value="editor">Editor</SelectItem>
                <SelectItem value="viewer">Viewer</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {teams.length > 0 && (
            <div className="space-y-2">
              <Label>Assign to teams</Label>
              {/* Design-review pass-3 issue 3B: promote team-assignment context to PaceSays. */}
              <PaceSays>
                Pace nudges members based on their team's plans - pick where they should focus first. Members only see plans belonging to their assigned teams.
              </PaceSays>
              <div
                role="group"
                aria-label="Team assignments"
                className="space-y-2 max-h-48 overflow-y-auto rounded-lg p-2"
                style={{ background: tokens.bg.subtle, border: `1px solid ${tokens.border.default}` }}
              >
                {teams.map((team) => {
                  const assignment = teamAssignments.find((a) => a.teamId === team.id);
                  const isSelected = !!assignment;
                  return (
                    <div
                      key={team.id}
                      onClick={() => toggleTeam(team.id)}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-lg px-3 py-2 cursor-pointer focus-within:ring-2 focus-within:ring-ring",
                        isSelected ? "bg-muted" : "hover:bg-muted",
                      )}
                    >
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => toggleTeam(team.id)}
                          aria-label={`Assign ${team.name}`}
                          // Stop propagation so the wrapper's onClick doesn't double-fire the toggle.
                          onClick={(e) => e.stopPropagation()}
                        />
                        <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: team.color || "var(--ed-accent)" }} />
                        <span className="text-sm truncate" style={{ color: tokens.fg[2] }}>
                          {team.name}
                          {team.isDefault && (
                            <span className="text-[10px] ml-1" style={{ color: tokens.fg[4] }}>(default)</span>
                          )}
                        </span>
                      </div>
                      {assignment && (
                        <Select
                          value={assignment.role}
                          onValueChange={(r) => updateTeamRole(team.id, r)}
                        >
                          <SelectTrigger
                            aria-label={`Role for ${team.name}`}
                            className="h-7 w-24 text-[11px] shrink-0"
                            style={{ background: tokens.bg.surface, borderColor: tokens.border.default, color: tokens.fg[3] }}
                            // M7: stop propagation so clicking the role picker doesn't toggle the team row.
                            onClick={(e) => e.stopPropagation()}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {/* M1: backend enum is "lead"; UI surfaces as "Admin" - see userTeamRoles in shared/schema.ts */}
                            <SelectItem value="lead">Admin</SelectItem>
                            <SelectItem value="editor">Editor</SelectItem>
                            <SelectItem value="viewer">Viewer</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {errorMessage && <p className="text-xs" style={{ color: tokens.status.errorLight }}>{errorMessage}</p>}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:gap-3">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!email || isPending} className="gap-2">
            {isPending && <Loader2 size={14} className="animate-spin" />}
            Send invitation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
