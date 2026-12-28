import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SkeletonTableRow } from "@/components/ui/skeleton-screens";
import { useSearch } from "wouter";
import { TeamTaskSettings } from "./TeamTaskSettings";
import { tasksCopy } from "@/lib/copy/tasks";
import { SettingsCard } from "./SettingsCard";
import { PaceSays } from "@/components/pace/PaceSays";
import { EmptyState } from "@/components/ui/empty-state";
import { TEAM_COLORS, tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { settingsCopy } from "@/lib/copy/settings";
import { openUpgrade } from "@/edition";
import {
  useTeams,
  useCreateTeam,
  useUpdateTeam,
  useDeleteTeam,
  useTeamMembers,
  useAddTeamMember,
  useUpdateTeamMemberRole,
  useRemoveTeamMember,
  useWorkspaceMembers,
  peopleOnly,
  isAgentMember,
  type Team,
} from "@/hooks/use-api";

/**
 * TeamsPanel - v2 deep-form for the Teams settings tab.
 *
 * Lifted from the inline `renderTeams` in `pages/dashboard/Settings.tsx`
 * (~219 LoC). Restyled to v2 tokens, density-aware rows, semantic
 * `role="list"` markup, Pace-voiced copy, skeleton-on-load, and an
 * AlertDialog for destructive delete.
 *
 * Per design decision D1 (2026-05-04), row click does NOT navigate to a
 * separate /settings/teams/:id surface - that's deferred. But the prior
 * inline "Manage members" expander IS a first-class capability (only UI
 * for retroactive add/remove/role-change of workspace members on a team)
 * so it's preserved here as an in-row collapsible expander.
 */
export interface TeamsPanelProps {
  workspaceId: string;
  isAdmin: boolean;
  /** How many teams the workspace's plan allows, the default one included. Unset or -1: no limit. */
  maxTeams?: number;
}


export function TeamsPanel({ workspaceId, isAdmin, maxTeams = -1 }: TeamsPanelProps) {
  const density = useDensity();
  const ROW_EXIT_MARGIN = -(density.rowPadY * 2 + 32);

  const { data: teamsResp, isLoading } = useTeams(workspaceId);
  const teams = useMemo(() => teamsResp?.teams ?? [], [teamsResp]);

  // The plan's team count is used up (the server counts the same rows and
  // refuses the next one). Cloud opens the upgrade prompt from the create
  // button; an edition with nothing to sell drops the button and says why.
  const atTeamLimit = !isLoading && maxTeams !== -1 && teams.length >= maxTeams;
  const canCreate = isAdmin && (!atTeamLimit || openUpgrade !== null);
  const startCreate = () => (atTeamLimit ? openUpgrade?.("teams") : setCreateOpen(true));

  // All workspace members - needed by the in-row Manage expander to power
  // the "Add member" picker. Only fetched when admin so non-admins don't
  // see the Manage UI at all.
  const { data: workspaceMembersResp } = useWorkspaceMembers(
    isAdmin ? workspaceId : null,
  );
  const allWorkspaceMembers = useMemo(
    // An agent keeps the one team it was added to (decision 0015).
    () => peopleOnly(workspaceMembersResp?.members ?? []),
    [workspaceMembersResp],
  );

  const createMut = useCreateTeam(workspaceId);
  const deleteMut = useDeleteTeam(workspaceId);

  // Dialogs
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Team | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Team | null>(null);

  // Per-row Manage expander - single-open at a time.
  const [expandedTeamId, setExpandedTeamId] = useState<string | null>(null);
  const search = useSearch();
  // Task settings open per team; ?team= (the Tasks page's "Turn on cycles" link) opens one on arrival.
  const [taskTeamId, setTaskTeamId] = useState<string | null>(
    () => new URLSearchParams(search).get("team"),
  );

  // Form state shared between create + edit dialogs.
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formColor, setFormColor] = useState(TEAM_COLORS[0]);
  // Parent-team picker - create-only; edit dialog doesn't expose this
  // because the prior inline form didn't either.
  const [formParentId, setFormParentId] = useState<string | null>(null);

  // Roving-tabindex refs for the color radiogroup. Arrow / Home / End move
  // focus AND change the selected color (standard ARIA radiogroup pattern).
  const colorRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const handleColorKeyDown = (e: React.KeyboardEvent, index: number) => {
    let next = index;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (index + 1) % TEAM_COLORS.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (index - 1 + TEAM_COLORS.length) % TEAM_COLORS.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = TEAM_COLORS.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    setFormColor(TEAM_COLORS[next]);
    // Focus synchronously - element.focus() bypasses tabIndex, so the target
    // takes focus regardless of which radio currently owns the roving 0. The
    // tabIndex flips to 0 on the next render anyway. Synchronous beats rAF
    // here because subsequent keypresses can't queue before focus moves.
    colorRefs.current[next]?.focus();
  };

  // Update mutation is keyed per team - only construct when an edit target
  // exists so we don't leak hooks (it's safe to leave the editTeamId as a
  // stable string when null because the mutation isn't fired in that branch).
  const updateMut = useUpdateTeam(workspaceId, editTarget?.id ?? "");

  // Reset form state when opening/closing dialogs to prevent stale values.
  useEffect(() => {
    if (createOpen) {
      setFormName("");
      setFormDesc("");
      setFormColor(TEAM_COLORS[0]);
      setFormParentId(null);
    }
  }, [createOpen]);

  useEffect(() => {
    if (editTarget) {
      setFormName(editTarget.name);
      setFormDesc(editTarget.description ?? "");
      setFormColor(editTarget.color ?? TEAM_COLORS[0]);
      // Parent-team is not editable post-creation; just hold prior value
      // for completeness in case we ever expose it.
      setFormParentId(editTarget.parentTeamId ?? null);
    }
  }, [editTarget]);

  const dialogOpen = createOpen || !!editTarget;
  const isEditing = !!editTarget;

  const handleSubmit = async () => {
    const trimmed = formName.trim();
    if (!trimmed) return;
    try {
      if (isEditing && editTarget) {
        await updateMut.mutateAsync({
          name: trimmed,
          description: formDesc || null,
          color: formColor,
        });
        toast.success(`${trimmed} updated`);
      } else {
        await createMut.mutateAsync({
          name: trimmed,
          description: formDesc || undefined,
          color: formColor,
          parentTeamId: formParentId,
        });
        toast.success(`${trimmed} created`);
      }
      setCreateOpen(false);
      setEditTarget(null);
    } catch (err) {
      toast.error(
        (err as Error)?.message ??
          (isEditing
            ? "Couldn't update team - try again"
            : "Couldn't create team - try again"),
      );
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    try {
      await deleteMut.mutateAsync(target.id);
      toast.success(`${target.name} deleted`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(
        (err as Error)?.message ??
          `Couldn't delete ${target.name} - try again`,
      );
    }
  };

  const isEmptyExceptCompany =
    teams.length === 0 ||
    (teams.length === 1 && teams.some((t) => t.isDefault));

  const isMutating = createMut.isPending || updateMut.isPending;
  const submitLabel = isEditing
    ? settingsCopy.cards.teams.edit.submit
    : settingsCopy.cards.teams.create.submit;

  return (
    <div style={{ maxWidth: 960 }}>
      <SettingsCard
        icon={<Users size={14} />}
        title={settingsCopy.cards.teams.title}
        description={settingsCopy.cards.teams.subtitle}
        action={
          canCreate ? (
            <Button
              onClick={startCreate}
              className="gap-2"
              style={{
                background: tokens.gradient.primary,
                color: tokens.bg.canvas,
                boxShadow: tokens.gradient.primaryShadow,
              }}
            >
              <Plus size={14} aria-hidden /> Create team
            </Button>
          ) : null
        }
      >
        {/* PaceSays intro - only when teams beyond Company exist. */}
        {!isLoading && teams.length > 1 && (
          <div style={{ marginBottom: 12 }}>
            <PaceSays>{settingsCopy.cards.teams.paceSays.intro}</PaceSays>
          </div>
        )}

        {atTeamLimit && !isEmptyExceptCompany && (
          <p className="caption" style={{ marginBottom: 12 }} data-testid="team-limit-note">
            {settingsCopy.cards.teams.limit(maxTeams)}
          </p>
        )}

        {isLoading ? (
          <div
            style={{
              background: tokens.bg.subtle,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            {Array.from({ length: 3 }).map((_, i) => (
              <SkeletonTableRow key={i} columns={3} />
            ))}
          </div>
        ) : isEmptyExceptCompany ? (
          <EmptyState
            icon={Users}
            title="One team for now"
            description={
              atTeamLimit ? settingsCopy.cards.teams.limit(maxTeams) : settingsCopy.cards.teams.paceSays.empty
            }
            primaryCTA={
              canCreate
                ? {
                    label: "Create your first team",
                    onClick: startCreate,
                    primary: true,
                  }
                : undefined
            }
          />
        ) : (
          <div
            role="list"
            style={{
              background: tokens.bg.subtle,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            <AnimatePresence initial={false}>
              {teams.map((team, idx) => {
                const isLast = idx === teams.length - 1;
                const memberCount = team.memberCount ?? 0;
                const isExpanded = expandedTeamId === team.id;
                return (
                  <motion.div
                    key={team.id}
                    role="listitem"
                    layout
                    initial={false}
                    exit={{
                      opacity: 0,
                      marginTop: ROW_EXIT_MARGIN,
                      transition: { duration: 0.15 },
                    }}
                    style={{
                      borderBottom: isLast
                        ? "none"
                        : `1px solid ${tokens.border.default}`,
                    }}
                  >
                    <div
                      className="flex items-center gap-3 px-4"
                      style={{
                        paddingTop: density.rowPadY,
                        paddingBottom: density.rowPadY,
                      }}
                    >
                      <span
                        aria-hidden
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: 999,
                          backgroundColor: team.color || tokens.accent.violet,
                          flexShrink: 0,
                        }}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-sm font-medium truncate"
                            style={{ color: tokens.fg[1] }}
                          >
                            {team.name}
                          </span>
                          {team.isDefault && (
                            <span
                              style={{
                                font: `500 10px/1 ${tokens.font.mono}`,
                                letterSpacing: "0.1em",
                                textTransform: "uppercase",
                                padding: "2px 6px",
                                borderRadius: 4,
                                background: tokens.bg.subtle,
                                color: tokens.fg[3],
                                border: `1px solid ${tokens.border.default}`,
                                flexShrink: 0,
                              }}
                            >
                              Default
                            </span>
                          )}
                        </div>
                        {team.description && (
                          <p
                            className="text-xs truncate"
                            style={{ color: tokens.fg[4], marginTop: 2 }}
                          >
                            {team.description}
                          </p>
                        )}
                      </div>
                      <span
                        className="text-xs whitespace-nowrap"
                        style={{ color: tokens.fg[4] }}
                      >
                        {memberCount} {memberCount === 1 ? "member" : "members"}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={
                          taskTeamId === team.id
                            ? tasksCopy.teamSettings.close(team.name)
                            : tasksCopy.teamSettings.open(team.name)
                        }
                        aria-expanded={taskTeamId === team.id}
                        onClick={() => setTaskTeamId(taskTeamId === team.id ? null : team.id)}
                        style={{ color: tokens.fg[3] }}
                      >
                        {tasksCopy.teamSettings.title}
                      </Button>
                      {isAdmin && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={
                              isExpanded
                                ? `Hide members of ${team.name}`
                                : `Manage members of ${team.name}`
                            }
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedTeamId(isExpanded ? null : team.id)
                            }
                            style={{ color: tokens.fg[3] }}
                          >
                            {isExpanded ? (
                              <ChevronUp size={14} aria-hidden />
                            ) : (
                              <ChevronDown size={14} aria-hidden />
                            )}
                          </Button>
                          {!team.isDefault && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Edit ${team.name}`}
                                onClick={() => setEditTarget(team)}
                                style={{ color: tokens.fg[3] }}
                              >
                                <Pencil size={14} aria-hidden />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Delete ${team.name}`}
                                onClick={() => setDeleteTarget(team)}
                                style={{ color: tokens.status.errorLight }}
                              >
                                <Trash2 size={14} aria-hidden />
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {taskTeamId === team.id && (
                      <div
                        style={{
                          padding: "12px 16px 16px",
                          borderTop: `1px solid ${tokens.border.default}`,
                          background: tokens.bg.surface,
                        }}
                      >
                        <TeamTaskSettings workspaceId={workspaceId} team={team} isAdmin={isAdmin} />
                      </div>
                    )}

                    {/* Manage-members expander - admin-only, single-open. */}
                    <AnimatePresence initial={false}>
                      {isExpanded && (
                        <motion.div
                          key="manage"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.2 }}
                          style={{ overflow: "hidden" }}
                        >
                          <div
                            style={{
                              padding: "12px 16px 16px",
                              borderTop: `1px solid ${tokens.border.default}`,
                              background: tokens.bg.surface,
                            }}
                          >
                            <TeamMemberManager
                              workspaceId={workspaceId}
                              teamId={team.id}
                              allWorkspaceMembers={allWorkspaceMembers}
                            />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </SettingsCard>

      {/* Create + Edit dialog (shared form). */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setCreateOpen(false);
            setEditTarget(null);
          }
        }}
      >
        <DialogContent className="max-w-[calc(100vw-32px)] max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isEditing
                ? settingsCopy.cards.teams.edit.title
                : settingsCopy.cards.teams.create.title}
            </DialogTitle>
            <DialogDescription>
              {isEditing
                ? settingsCopy.cards.teams.edit.description
                : settingsCopy.cards.teams.create.description}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="team-name" style={{ color: tokens.fg[3] }}>
                {settingsCopy.cards.teams.create.nameLabel}
              </Label>
              <Input
                id="team-name"
                autoFocus
                placeholder={settingsCopy.cards.teams.create.namePlaceholder}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                style={{
                  background: tokens.bg.subtle,
                  borderColor: tokens.border.default,
                  color: tokens.fg[1],
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="team-desc" style={{ color: tokens.fg[3] }}>
                {settingsCopy.cards.teams.create.descLabel}
              </Label>
              <Input
                id="team-desc"
                placeholder={settingsCopy.cards.teams.create.descPlaceholder}
                value={formDesc}
                onChange={(e) => setFormDesc(e.target.value)}
                style={{
                  background: tokens.bg.subtle,
                  borderColor: tokens.border.default,
                  color: tokens.fg[1],
                }}
              />
            </div>

            {/* Parent-team picker - create-only. Mirrors the prior inline
              behavior; edit dialog doesn't surface this since reparenting
              wasn't supported there either. */}
            {!isEditing && teams.length > 0 && (
              <div className="space-y-1.5">
                <Label
                  htmlFor="parent-team-select"
                  style={{ color: tokens.fg[3] }}
                >
                  Parent team (optional)
                </Label>
                <Select
                  value={formParentId ?? "none"}
                  onValueChange={(v) =>
                    setFormParentId(v === "none" ? null : v)
                  }
                >
                  <SelectTrigger
                    id="parent-team-select"
                    style={{
                      background: tokens.bg.subtle,
                      borderColor: tokens.border.default,
                      color: tokens.fg[1],
                    }}
                  >
                    <SelectValue placeholder="None (root team)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None (root team)</SelectItem>
                    {teams.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label
                id="team-color-label"
                style={{ color: tokens.fg[3], display: "block" }}
              >
                {settingsCopy.cards.teams.create.colorLabel}
              </Label>
              <div
                role="radiogroup"
                aria-labelledby="team-color-label"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(5, 24px)",
                  gap: 8,
                }}
              >
                {TEAM_COLORS.map((color, index) => {
                  const selected = color === formColor;
                  return (
                    <button
                      key={color}
                      ref={(el) => {
                        colorRefs.current[index] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`Pick color ${color}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setFormColor(color)}
                      onKeyDown={(e) => handleColorKeyDown(e, index)}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 999,
                        background: color,
                        border: "none",
                        cursor: "pointer",
                        outline: selected
                          ? `2px solid ${tokens.fg[1]}`
                          : "none",
                        outlineOffset: 2,
                        transform: selected ? "scale(1.1)" : "scale(1)",
                        transition: "transform 150ms ease, outline 150ms ease",
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {(createMut.isError || updateMut.isError) && (
              <p className="text-xs" style={{ color: tokens.status.errorLight }}>
                {((isEditing ? updateMut.error : createMut.error) as Error)
                  ?.message ?? "Something went wrong."}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setCreateOpen(false);
                setEditTarget(null);
              }}
              style={{ color: tokens.fg[3] }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={!formName.trim() || isMutating}
              style={{
                background: tokens.gradient.primary,
                color: tokens.bg.canvas,
                boxShadow: tokens.gradient.primaryShadow,
              }}
            >
              {isMutating ? "Saving…" : submitLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm. */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {settingsCopy.cards.teams.delete.title}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {settingsCopy.cards.teams.delete.description}
              {deleteTarget && (
                <>
                  {" "}
                  <strong style={{ color: tokens.fg[2] }}>
                    {deleteTarget.name}
                  </strong>{" "}
                  will be removed.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-(--drift) hover:opacity-90"
            >
              {settingsCopy.cards.teams.delete.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * TeamMemberManager - in-row expander UI to add/remove existing workspace
 * members from a team and change their per-team role.
 *
 * Restored from the pre-extraction Settings.tsx (commit 3114b80) and
 * restyled to v2 tokens. This is the ONLY UI in the app for retroactively
 * managing per-team membership; the C-1b TeamMembersPanel only handles
 * invite-time team assignment.
 */
interface WorkspaceMemberRow {
  userId: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  role: string;
}

function TeamMemberManager({
  workspaceId,
  teamId,
  allWorkspaceMembers,
}: {
  workspaceId: string;
  teamId: string;
  allWorkspaceMembers: WorkspaceMemberRow[];
}) {
  const { data: teamMembersData, isLoading } = useTeamMembers(
    workspaceId,
    teamId,
  );
  const addMemberMutation = useAddTeamMember(workspaceId, teamId);
  const updateRoleMutation = useUpdateTeamMemberRole(workspaceId, teamId);
  const removeMemberMutation = useRemoveTeamMember(workspaceId, teamId);

  const [addUserId, setAddUserId] = useState("");
  const [addRole, setAddRole] = useState("editor");

  const teamMembers = teamMembersData?.members ?? [];
  const teamMemberIds = useMemo(
    () => new Set(teamMembers.map((m) => m.userId)),
    [teamMembers],
  );
  const availableMembers = useMemo(
    () => allWorkspaceMembers.filter((m) => !teamMemberIds.has(m.userId)),
    [allWorkspaceMembers, teamMemberIds],
  );
  const wsRoleMap = useMemo(
    () => new Map(allWorkspaceMembers.map((m) => [m.userId, m.role])),
    [allWorkspaceMembers],
  );

  const handleAddMember = async () => {
    if (!addUserId) return;
    try {
      await addMemberMutation.mutateAsync({ userId: addUserId, role: addRole });
      setAddUserId("");
      setAddRole("editor");
    } catch (err) {
      toast.error((err as Error)?.message ?? "Couldn't add member - try again");
    }
  };

  const handleUpdateRole = async (userId: string, role: string) => {
    try {
      await updateRoleMutation.mutateAsync({ userId, role });
    } catch (err) {
      toast.error(
        (err as Error)?.message ?? "Couldn't update role - try again",
      );
    }
  };

  const handleRemove = async (userId: string) => {
    try {
      await removeMemberMutation.mutateAsync(userId);
    } catch (err) {
      toast.error(
        (err as Error)?.message ?? "Couldn't remove member - try again",
      );
    }
  };

  return (
    <div className="space-y-3">
      <div
        style={{
          font: `600 10px/1 ${tokens.font.mono}`,
          letterSpacing: "0.16em",
          textTransform: "uppercase",
          color: tokens.fg[4],
        }}
      >
        Members
      </div>

      {isLoading ? (
        <div
          style={{
            background: tokens.bg.subtle,
            border: `1px solid ${tokens.border.default}`,
            borderRadius: 8,
            overflow: "hidden",
          }}
        >
          {Array.from({ length: 3 }).map((_, i) => (
            <SkeletonTableRow key={i} columns={3} />
          ))}
        </div>
      ) : teamMembers.length === 0 ? (
        <p className="text-xs" style={{ color: tokens.fg[4] }}>
          No members yet.
        </p>
      ) : (
        <ul className="space-y-2" role="list">
          {teamMembers.map((member) => {
            const wsRole = wsRoleMap.get(member.userId);
            const initials =
              member.fullName
                ?.split(" ")
                .map((n) => n[0])
                .join("")
                .toUpperCase()
                .slice(0, 2) || "?";
            return (
              <li
                key={member.userId}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar
                    className="h-6 w-6"
                    style={{ border: `1px solid ${tokens.border.default}` }}
                  >
                    <AvatarImage src={member.avatarUrl ?? undefined} alt={member.fullName ?? "Team member"} />
                    <AvatarFallback className="text-[9px]">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="text-xs font-medium truncate"
                        style={{ color: tokens.fg[2] }}
                      >
                        {member.fullName || member.email}
                      </span>
                      {isAgentMember(member) && <span className="stamp stamp-quiet">{settingsCopy.cards.agents.tag}</span>}
                      {(wsRole === "owner" || wsRole === "admin") && (
                        <span
                          style={{
                            font: `500 9px/1 ${tokens.font.mono}`,
                            letterSpacing: "0.1em",
                            textTransform: "uppercase",
                            padding: "2px 5px",
                            borderRadius: 4,
                            background: `${tokens.accent.violet}1A`,
                            color: tokens.accent.violetLight,
                            border: `1px solid ${tokens.accent.violet}33`,
                            flexShrink: 0,
                          }}
                        >
                          {wsRole}
                        </span>
                      )}
                    </div>
                    {!isAgentMember(member) && (
                      <span
                        className="text-[10px] truncate block"
                        style={{ color: tokens.fg[4] }}
                      >
                        {member.email}
                      </span>
                    )}
                  </div>
                </div>
                {/* An agent keeps the team and role it was added with (decision 0015); Settings, Agents removes it. */}
                {!isAgentMember(member) && <div className="flex items-center gap-2 shrink-0">
                  <Select
                    value={member.role}
                    onValueChange={(newRole) =>
                      handleUpdateRole(member.userId, newRole)
                    }
                  >
                    <SelectTrigger
                      aria-label={`Role for ${member.fullName || member.email}`}
                      className="h-7 w-24 text-[11px]"
                      style={{
                        background: tokens.bg.subtle,
                        borderColor: tokens.border.default,
                        color: tokens.fg[3],
                      }}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="lead">Lead</SelectItem>
                      <SelectItem value="editor">Editor</SelectItem>
                      <SelectItem value="viewer">Viewer</SelectItem>
                    </SelectContent>
                  </Select>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${member.fullName || member.email} from team`}
                        style={{ color: tokens.status.errorLight }}
                      >
                        <X size={14} aria-hidden />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          Remove {member.fullName || member.email}?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          They'll lose access to this team's plans and KRs but
                          will remain a workspace member.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => handleRemove(member.userId)}
                          className="bg-(--drift) hover:opacity-90"
                        >
                          Remove
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>}
              </li>
            );
          })}
        </ul>
      )}

      {availableMembers.length > 0 && (
        <div className="flex items-center gap-2 pt-1">
          <Select value={addUserId} onValueChange={setAddUserId}>
            <SelectTrigger
              aria-label="Add member to team"
              className="h-7 flex-1 text-xs"
              style={{
                background: tokens.bg.subtle,
                borderColor: tokens.border.default,
                color: tokens.fg[3],
              }}
            >
              <SelectValue placeholder="Add member..." />
            </SelectTrigger>
            <SelectContent>
              {availableMembers.map((m) => (
                <SelectItem key={m.userId} value={m.userId}>
                  {m.fullName || m.email}
                  <span
                    className="ml-1 text-[10px]"
                    style={{ color: tokens.fg[4] }}
                  >
                    {m.email}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={addRole} onValueChange={setAddRole}>
            <SelectTrigger
              aria-label="Role for new team member"
              className="h-7 w-24 text-xs"
              style={{
                background: tokens.bg.subtle,
                borderColor: tokens.border.default,
                color: tokens.fg[3],
              }}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="lead">Lead</SelectItem>
              <SelectItem value="editor">Editor</SelectItem>
              <SelectItem value="viewer">Viewer</SelectItem>
            </SelectContent>
          </Select>
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={handleAddMember}
            disabled={!addUserId || addMemberMutation.isPending}
            style={{
              background: tokens.gradient.primary,
              color: tokens.bg.canvas,
              boxShadow: tokens.gradient.primaryShadow,
            }}
          >
            Add
          </Button>
        </div>
      )}
    </div>
  );
}
