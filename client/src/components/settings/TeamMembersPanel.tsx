import { useMemo, useState } from "react";
import { Search, Users, Plus, Mail, Trash2, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import posthog from "posthog-js";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { SkeletonTableRow } from "@/components/ui/skeleton-screens";
import {
  useWorkspaceMembers,
  peopleOnly,
  useWorkspaceInvitations,
  useTeams,
  useInviteMember,
  useUpdateWorkspaceMemberRole,
  useRemoveWorkspaceMember,
  useRevokeWorkspaceInvitation,
  type PendingInvitation,
} from "@/hooks/use-api";
import { useAuth } from "@/context/AuthContext";
import { useDensity } from "@/hooks/use-density";
import { tokens } from "@/lib/design-tokens";
import { settingsCopy } from "@/lib/copy/settings";
import { SettingsCard } from "./SettingsCard";
import { InviteMemberDialog } from "./InviteMemberDialog";
import { toastInviteLink } from "./invite-toast";
import { PaceSays } from "@/components/pace/PaceSays";
import { EmptyState } from "@/components/ui/empty-state";
import { JoinRequests } from "@/edition";

/**
 * TeamMembersPanel - v2 deep-form for the Team members settings tab.
 *
 * Lifted from the inline `renderTeamMembers` in `pages/dashboard/Settings.tsx`
 * (~400 LoC). Restyled to v2 tokens, and adds row-level Role-change Select +
 * Remove AlertDialog for admins. Critically, the self-modify guard (eng-review
 * 1D) prevents an admin from demoting/removing themselves from their own row
 * the failure mode that previously locked workspaces out.
 *
 * Semantic <table> markup with <th scope="col"> is used so screen readers
 * announce the column headers. The visual layout is grid-based via inline
 * Tailwind classes, but the DOM is real table semantics.
 */
export interface TeamMembersPanelProps {
  workspaceId: string;
  isAdmin: boolean;
}

const ROLE_BADGE_STYLES: Record<string, { border: string; bg: string; color: string }> = {
  owner: {
    border: tokens.status.tonalBorder.violet,
    bg: tokens.status.tonalBg.violet,
    color: tokens.accent.violetLight,
  },
  admin: {
    border: tokens.status.tonalBorder.violet,
    bg: tokens.status.tonalBg.violet,
    color: tokens.accent.violetLight,
  },
  editor: {
    border: tokens.status.tonalBorder.green,
    bg: tokens.status.tonalBg.green,
    color: tokens.status.tonalFg.green,
  },
  member: {
    border: tokens.status.tonalBorder.green,
    bg: tokens.status.tonalBg.green,
    color: tokens.status.tonalFg.green,
  },
  viewer: {
    border: tokens.border.strong,
    bg: tokens.bg.elevated,
    color: tokens.fg[3],
  },
};

function roleBadgeStyle(role: string) {
  return ROLE_BADGE_STYLES[role.toLowerCase()] ?? ROLE_BADGE_STYLES.viewer;
}

function capitalize(s: string) {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function getInitials(name: string): string {
  return (
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "?"
  );
}

export function TeamMembersPanel({ workspaceId, isAdmin }: TeamMembersPanelProps) {
  const density = useDensity();
  // Code-review fix #2: derive exit-margin from density so the row collapse
  // matches the actual rendered row height across compact/comfortable/spacious.
  // Avatar+text content is ~32px tall; total row = 2 * rowPadY + content.
  const ROW_EXIT_MARGIN = -(density.rowPadY * 2 + 32);
  // Code-review fix #10: name the small-team threshold so it's a one-line tunable.
  const SMALL_TEAM_THRESHOLD = 5;
  const { user, currentWorkspace } = useAuth();
  // Only an owner makes or invites admins; the server answers anyone else 403.
  const isWorkspaceOwner = currentWorkspace?.role === "owner";
  const currentUserId = user?.id ?? null;

  const [inviteOpen, setInviteOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("All");
  const [resendingId, setResendingId] = useState<string | null>(null);

  const { data: membersData, isLoading: isMembersLoading } =
    useWorkspaceMembers(workspaceId);
  // The list is admins only on the server: anyone else would get a 403.
  const { data: invitationsData } = useWorkspaceInvitations(isAdmin ? workspaceId : null);
  const { data: teamsData } = useTeams(workspaceId);
  const inviteMutation = useInviteMember(workspaceId);
  const updateRoleMutation = useUpdateWorkspaceMemberRole(workspaceId);
  const removeMutation = useRemoveWorkspaceMember(workspaceId);
  const revokeMutation = useRevokeWorkspaceInvitation(workspaceId);

  // Agents have their own section, where removing one also revokes its key.
  const members = peopleOnly(membersData?.members ?? []);
  const pendingInvitations = invitationsData?.invitations ?? [];
  const teamsList = teamsData?.teams ?? [];

  // Decision 9: alphabetical sort by fullName/email, case-insensitive ascending.
  const sortedMembers = useMemo(() => {
    return [...members].sort((a: any, b: any) => {
      const aKey = (a.fullName || a.email || "").toLowerCase();
      const bKey = (b.fullName || b.email || "").toLowerCase();
      return aKey.localeCompare(bKey);
    });
  }, [members]);

  const sortedFilteredMembers = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const r = roleFilter.toLowerCase();
    return sortedMembers.filter((member: any) => {
      const name = (member.fullName || member.email || "").toLowerCase();
      const email = (member.email || "").toLowerCase();
      const matchesSearch = !q || name.includes(q) || email.includes(q);
      const memberRole = (member.role || "").toLowerCase();
      const matchesRole = roleFilter === "All" || memberRole === r;
      return matchesSearch && matchesRole;
    });
  }, [sortedMembers, searchQuery, roleFilter]);

  const sortedFilteredInvitations = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const r = roleFilter.toLowerCase();
    return [...pendingInvitations]
      .sort((a, b) => a.email.toLowerCase().localeCompare(b.email.toLowerCase()))
      .filter((inv) => {
        const matchesSearch = !q || inv.email.toLowerCase().includes(q);
        const matchesRole =
          roleFilter === "All" || inv.role.toLowerCase() === r;
        return matchesSearch && matchesRole;
      });
  }, [pendingInvitations, searchQuery, roleFilter]);

  const isEmpty =
    !isMembersLoading &&
    sortedFilteredMembers.length === 0 &&
    sortedFilteredInvitations.length === 0 &&
    !searchQuery &&
    roleFilter === "All";

  const inviteErrorMessage = inviteMutation.isError
    ? (inviteMutation.error as Error | undefined)?.message ??
      "Failed to send invitation. Please try again."
    : null;

  // ───── Handlers ─────────────────────────────────────────────────────────

  const handleInvite = async (data: {
    email: string;
    role: string;
    teamAssignments: { teamId: string; role: string }[] | undefined;
  }) => {
    try {
      const result = await inviteMutation.mutateAsync(data);
      posthog.capture("team_member_invited", { role: data.role });
      setInviteOpen(false);
      if (toastInviteLink(result, data.email)) return;
      // Design-review Pass 3 Issue 3A: Gmail-style 8s Undo on the invite-sent
      // toast so a typo (e.g. "ada2@" instead of "ada@") is recoverable in one
      // click without scrolling to find the pending invite + confirming Revoke.
      const invitationId = (result as { invitation?: { id?: string } })?.invitation?.id;
      toast.success(`Invitation sent to ${data.email}`, {
        duration: 8000,
        action: invitationId
          ? {
              label: "Undo",
              onClick: () => {
                revokeMutation.mutate(invitationId);
                toast("Invitation revoked");
              },
            }
          : undefined,
      });
    } catch {
      // Surfaced via inviteMutation.error → InviteMemberDialog errorMessage.
    }
  };

  const handleResend = async (invitation: PendingInvitation) => {
    setResendingId(invitation.id);
    try {
      const result = await inviteMutation.mutateAsync({
        email: invitation.email,
        role: invitation.role,
        teamAssignments: invitation.teamAssignments ?? undefined,
      });
      if (!toastInviteLink(result, invitation.email)) {
        toast.success(`Invitation resent to ${invitation.email}`);
      }
    } catch (err) {
      toast.error(
        (err as Error)?.message ?? "Failed to resend invitation. Please try again.",
      );
    } finally {
      setResendingId(null);
    }
  };

  const handleRevoke = async (invitationId: string, email: string) => {
    try {
      await revokeMutation.mutateAsync(invitationId);
      toast.success(`Invitation to ${email} revoked`);
    } catch (err) {
      toast.error(
        (err as Error)?.message ?? "Failed to revoke invitation. Please try again.",
      );
    }
  };

  const handleRoleChange = async (userId: string, role: string) => {
    try {
      await updateRoleMutation.mutateAsync({ userId, role });
      toast.success("Role updated");
    } catch (err) {
      toast.error(
        (err as Error)?.message ?? "Failed to update role. Please try again.",
      );
    }
  };

  const handleRemove = async (userId: string, displayName: string) => {
    try {
      await removeMutation.mutateAsync(userId);
      toast.success(`${displayName} removed from workspace`);
    } catch (err) {
      toast.error(
        (err as Error)?.message ?? "Failed to remove member. Please try again.",
      );
    }
  };

  // Pace nudge: small team with no pending invites yet.
  const showSmallTeamNudge =
    pendingInvitations.length === 0 && members.length > 0 && members.length < SMALL_TEAM_THRESHOLD;

  return (
    <div style={{ maxWidth: 960 }}>
      <SettingsCard
        icon={<Users size={14} />}
        title={settingsCopy.cards.teamMembers.title}
        description={settingsCopy.cards.teamMembers.subtitle}
        action={
          isAdmin ? (
            <InviteMemberDialog
              open={inviteOpen}
              onOpenChange={setInviteOpen}
              onSubmit={handleInvite}
              teams={teamsList}
              isPending={inviteMutation.isPending}
              errorMessage={inviteErrorMessage}
              canInviteAdmin={isWorkspaceOwner}
              trigger={
                <Button
                  className="gap-2"
                  style={{
                    background: tokens.gradient.primary,
                    color: tokens.bg.canvas,
                    boxShadow: tokens.gradient.primaryShadow,
                  }}
                >
                  <Plus size={14} aria-hidden /> Invite teammate
                </Button>
              }
            />
          ) : null
        }
      >
        {isMembersLoading ? (
          <div
            style={{
              background: tokens.bg.subtle,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonTableRow key={i} />
            ))}
          </div>
        ) : isEmpty ? (
          <EmptyState
            icon={Sparkles}
            title={settingsCopy.cards.teamMembers.emptyTitle}
            description={settingsCopy.cards.teamMembers.emptyBody}
            primaryCTA={
              isAdmin
                ? {
                    label: "Invite teammate",
                    onClick: () => setInviteOpen(true),
                    primary: true,
                  }
                : undefined
            }
          />
        ) : (
          <>
            {/* Small-team Pace nudge - only when 1≤members<5 AND no pending. */}
            {showSmallTeamNudge && (
              <div className="mb-3">
                <PaceSays>{settingsCopy.cards.teamMembers.paceSaysSmallTeam}</PaceSays>
              </div>
            )}

            {/* Search + role filter */}
            <div
              className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between"
              style={{
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.default}`,
                borderRadius: 12,
                padding: "12px 16px",
              }}
            >
              <div className="relative w-full md:max-w-sm">
                <Label htmlFor="member-search" className="sr-only">
                  Search members
                </Label>
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: tokens.fg[4] }}
                  aria-hidden
                />
                <Input
                  id="member-search"
                  placeholder="Search by name or email..."
                  className="h-9 pl-9 text-sm"
                  style={{
                    background: tokens.bg.surface,
                    borderColor: tokens.border.default,
                    color: tokens.fg[2],
                  }}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger
                  aria-label="Role filter"
                  className="h-9 w-[140px] text-xs"
                  style={{
                    background: tokens.bg.surface,
                    borderColor: tokens.border.default,
                    color: tokens.fg[2],
                  }}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Roles</SelectItem>
                  <SelectItem value="Owner">Owner</SelectItem>
                  <SelectItem value="Admin">Admin</SelectItem>
                  <SelectItem value="Editor">Editor</SelectItem>
                  <SelectItem value="Viewer">Viewer</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Member table - semantic <table> for accessibility (eng-review 6B). */}
            <div
              className="rounded-xl overflow-hidden"
              style={{
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.default}`,
              }}
            >
              <table className="w-full">
                <thead>
                  <tr
                    className="grid grid-cols-12 gap-4 px-6 py-3 text-[11px] font-semibold uppercase tracking-[0.16em]"
                    style={{ background: tokens.bg.subtle, color: tokens.fg[4] }}
                  >
                    <th scope="col" className="col-span-5 text-left">
                      User
                    </th>
                    <th scope="col" className="col-span-2 text-left">
                      Role
                    </th>
                    <th
                      scope="col"
                      className="col-span-3 text-left hidden md:block"
                    >
                      Joined
                    </th>
                    <th scope="col" className="col-span-2 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody
                  className="divide-y"
                  style={{ borderColor: tokens.border.default }}
                >
                  <AnimatePresence initial={false}>
                    {sortedFilteredMembers.length === 0 &&
                    sortedFilteredInvitations.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-6 py-10 text-center text-sm"
                          style={{ color: tokens.fg[4] }}
                        >
                          No members match your search criteria.
                        </td>
                      </tr>
                    ) : null}

                    {sortedFilteredMembers.map((member: any) => {
                      const displayName =
                        member.fullName || member.email || "Unknown";
                      const role = (member.role || "member").toLowerCase();
                      const badgeStyle = roleBadgeStyle(role);
                      const initials = getInitials(displayName);
                      const isSelf = member.userId === currentUserId;
                      const isOwner = role === "owner";
                      const canManage = isAdmin && !isSelf && !isOwner;

                      return (
                        <motion.tr
                          key={member.id}
                          layout
                          initial={false}
                          exit={{
                            opacity: 0,
                            marginTop: ROW_EXIT_MARGIN,
                            transition: { duration: 0.15 },
                          }}
                          className="grid grid-cols-12 gap-4 px-6 text-sm hover:bg-muted transition-colors"
                          style={{
                            paddingTop: density.rowPadY,
                            paddingBottom: density.rowPadY,
                            color: tokens.fg[2],
                          }}
                        >
                          <td className="col-span-5 flex items-center gap-3">
                            <Avatar
                              className="h-9 w-9"
                              style={{
                                border: `1px solid ${tokens.border.default}`,
                              }}
                            >
                              <AvatarImage src={member.avatarUrl ?? undefined} alt={displayName} />
                              <AvatarFallback
                                className="text-xs font-semibold"
                                style={{
                                  background: tokens.status.tonalBg.violet,
                                  color: tokens.accent.violetLight,
                                }}
                              >
                                {initials}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div
                                className="font-medium truncate"
                                style={{ color: tokens.fg[1] }}
                              >
                                {displayName}
                              </div>
                              <div
                                className="text-xs truncate"
                                style={{ color: tokens.fg[4] }}
                              >
                                {member.email}
                              </div>
                            </div>
                          </td>

                          <td className="col-span-2 flex items-center">
                            {canManage ? (
                              <Select
                                value={role}
                                onValueChange={(r) =>
                                  handleRoleChange(member.userId, r)
                                }
                              >
                                <SelectTrigger
                                  aria-label={`Role for ${displayName}`}
                                  className="h-7 w-24 text-[11px]"
                                  style={{
                                    background: tokens.bg.surface,
                                    borderColor: tokens.border.default,
                                    color: tokens.fg[3],
                                  }}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {(isWorkspaceOwner || role === "admin") && <SelectItem value="admin">Admin</SelectItem>}
                                  <SelectItem value="editor">Editor</SelectItem>
                                  <SelectItem value="viewer">Viewer</SelectItem>
                                </SelectContent>
                              </Select>
                            ) : (
                              <span
                                className="rounded-full px-2 py-0.5 text-[11px] font-medium border"
                                style={{
                                  borderColor: badgeStyle.border,
                                  background: badgeStyle.bg,
                                  color: badgeStyle.color,
                                }}
                              >
                                {capitalize(role)}
                              </span>
                            )}
                          </td>

                          <td
                            className="col-span-3 items-center text-xs hidden md:flex"
                            style={{ color: tokens.fg[4] }}
                          >
                            {member.joinedAt
                              ? formatDistanceToNow(new Date(member.joinedAt), {
                                  addSuffix: true,
                                })
                              : "Unknown"}
                          </td>

                          <td className="col-span-2 flex items-center justify-end gap-2 text-xs">
                            {canManage ? (
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Remove ${displayName}`}
                                    style={{ color: tokens.status.errorLight }}
                                  >
                                    <Trash2 size={12} aria-hidden />
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      Remove {displayName}?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      They&apos;ll lose access to this workspace
                                      immediately. You can re-invite them later.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                      onClick={() =>
                                        handleRemove(member.userId, displayName)
                                      }
                                    >
                                      Yes, remove
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            ) : (
                              <>
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ background: tokens.status.success }}
                                />
                                <span style={{ color: tokens.status.successLight }}>
                                  Active
                                </span>
                              </>
                            )}
                          </td>
                        </motion.tr>
                      );
                    })}

                    {sortedFilteredInvitations.map((inv) => {
                      const role = (inv.role || "editor").toLowerCase();
                      const badgeStyle = roleBadgeStyle(role);
                      const emailInitials = inv.email.slice(0, 2).toUpperCase();
                      const sentAt = inv.createdAt
                        ? formatDistanceToNow(new Date(inv.createdAt), {
                            addSuffix: true,
                          })
                        : "recently";
                      return (
                        <motion.tr
                          key={`inv-${inv.id}`}
                          layout
                          initial={false}
                          exit={{
                            opacity: 0,
                            marginTop: ROW_EXIT_MARGIN,
                            transition: { duration: 0.15 },
                          }}
                          className="grid grid-cols-12 gap-4 px-6 text-sm opacity-70 hover:bg-muted transition-colors"
                          style={{
                            paddingTop: density.rowPadY,
                            paddingBottom: density.rowPadY,
                            color: tokens.fg[2],
                          }}
                        >
                          <td className="col-span-5 flex items-center gap-3">
                            <Avatar
                              className="h-9 w-9"
                              style={{
                                border: `1px dashed ${tokens.border.strong}`,
                              }}
                            >
                              <AvatarFallback
                                className="text-xs font-semibold"
                                style={{
                                  background: tokens.status.tonalBg.amber,
                                  color: tokens.status.warningLight,
                                }}
                              >
                                {emailInitials}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div
                                className="font-medium flex items-center gap-2 truncate"
                                style={{ color: tokens.fg[3] }}
                              >
                                {inv.email}
                                <Mail
                                  size={12}
                                  style={{ color: tokens.status.warningLight }}
                                  aria-hidden
                                />
                              </div>
                              <div
                                className="text-xs truncate"
                                style={{ color: tokens.fg[4] }}
                              >
                                Invited {sentAt}
                              </div>
                            </div>
                          </td>

                          <td className="col-span-2 flex items-center">
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium border"
                              style={{
                                borderColor: badgeStyle.border,
                                background: badgeStyle.bg,
                                color: badgeStyle.color,
                              }}
                            >
                              {capitalize(role)}
                            </span>
                          </td>

                          <td
                            className="col-span-3 items-center hidden md:flex"
                            style={{ color: tokens.fg[4] }}
                          >
                            <span
                              className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium border"
                              style={{
                                borderColor: tokens.status.tonalBorder.amber,
                                background: tokens.status.tonalBg.amber,
                                color: tokens.status.warningLight,
                              }}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ background: tokens.status.warning }}
                              />
                              Pending Invite
                            </span>
                          </td>

                          <td className="col-span-2 flex items-center justify-end gap-2 text-xs">
                            {isAdmin ? (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 text-xs"
                                  style={{ color: tokens.accent.violetLight }}
                                  onClick={() => handleResend(inv)}
                                  disabled={resendingId === inv.id}
                                  aria-label={`Resend invitation to ${inv.email}`}
                                >
                                  {resendingId === inv.id ? "Resending..." : "Resend"}
                                </Button>
                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 text-xs"
                                      style={{ color: tokens.status.errorLight }}
                                      aria-label={`Revoke invitation to ${inv.email}`}
                                    >
                                      Revoke
                                    </Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>
                                        Revoke invitation to {inv.email}?
                                      </AlertDialogTitle>
                                      <AlertDialogDescription>
                                        The invite link will stop working
                                        immediately. You can send a fresh invitation
                                        later.
                                      </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                                      <AlertDialogAction
                                        onClick={() => handleRevoke(inv.id, inv.email)}
                                      >
                                        Yes, revoke
                                      </AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              </>
                            ) : null}
                          </td>
                        </motion.tr>
                      );
                    })}
                  </AnimatePresence>
                </tbody>
              </table>

              <div
                className="flex items-center justify-between border-t px-6 py-3 text-[11px]"
                style={{
                  borderColor: tokens.border.default,
                  background: tokens.bg.subtle,
                  color: tokens.fg[4],
                }}
              >
                <span>
                  Showing {sortedFilteredMembers.length} of {members.length} member
                  {members.length !== 1 ? "s" : ""}
                  {pendingInvitations.length > 0 &&
                    ` + ${sortedFilteredInvitations.length} pending invite${
                      sortedFilteredInvitations.length !== 1 ? "s" : ""
                    }`}
                </span>
              </div>
            </div>
          </>
        )}
      </SettingsCard>
      {isAdmin && JoinRequests && <JoinRequests workspaceId={workspaceId} />}
    </div>
  );
}
