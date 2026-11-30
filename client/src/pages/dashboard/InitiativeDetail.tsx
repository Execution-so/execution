import { useState } from "react";
import { useRoute, useLocation } from "wouter";
import { CheckCircle2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/context/AuthContext";
import {
  useInitiative,
  useUpdateInitiative,
  useDeleteInitiative,
  useAddInitiativeComment,
} from "@/hooks/use-api";
import {
  useAddAssignees,
  useRemoveAssignee,
} from "@/hooks/use-initiative-assignees";

import { InitiativeHero } from "@/components/initiatives/InitiativeHero";
import { InitiativePaceSays } from "@/components/initiatives/InitiativePaceSays";
import { InitiativeComments } from "@/components/initiatives/InitiativeComments";
import { InitiativeActions } from "@/edition";
import { InitiativeActivityTimeline } from "@/components/initiatives/InitiativeActivityTimeline";
import { InitiativeRail } from "@/components/initiatives/InitiativeRail";
import { AssigneePickerDialog } from "@/components/initiatives/AssigneePickerDialog";
import { EditInitiativeModal } from "@/components/initiatives/EditInitiativeModal";
import { InitiativeTasks } from "@/components/tasks/InitiativeTasks";
import { InitiativeDriftPill } from "@/components/initiatives/InitiativeDriftPill";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { tokens } from "@/lib/design-tokens";
import type { InitiativeStatusEnum } from "@/lib/initiative-status-tone";
import type { InitiativeComment } from "@shared/schema";

interface CommentWithUser extends InitiativeComment {
  user: { id: string; fullName: string; avatarUrl: string | null };
}

// Kebab-menu anchor coordinates. The hidden Radix DropdownMenu trigger is
// anchored to the visual position of the hero's "More options" button.
// These track the shell layout - bump them if the topbar height or page
// gutter changes.
const TOPBAR_HEIGHT_PX = 64;
const PAGE_RIGHT_PADDING_PX = 24;

function Skeleton() {
  return (
    <div
      role="status"
      aria-label="Loading initiative details"
      data-testid="initiative-skeleton"
      className="space-y-4"
    >
      <div style={{ height: 80, background: tokens.bg.surface, borderRadius: 12 }} />
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12 lg:col-span-9 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} style={{ height: 100, background: tokens.bg.surface, borderRadius: 12 }} />
          ))}
        </div>
        <div className="col-span-12 lg:col-span-3 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} style={{ height: 120, background: tokens.bg.surface, borderRadius: 12 }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
      <h2 style={{ font: "600 18px/1 var(--sans)", color: tokens.fg[1] }}>
        This initiative isn't here.
      </h2>
      <p className="mt-2" style={{ color: tokens.fg[4] }}>
        It may have been deleted or moved.
      </p>
      <a
        href="/initiatives"
        className="mt-4 underline"
        style={{ color: tokens.accent.violetLight }}
      >
        ← Back to initiatives
      </a>
    </div>
  );
}

export default function InitiativeDetail() {
  const [, params] = useRoute("/initiatives/:id");
  const [, setLocation] = useLocation();
  const { currentWorkspace, user } = useAuth();

  const workspaceId = currentWorkspace?.id ?? null;
  const initiativeId = params?.id ?? null;

  const { data, isLoading, isError } = useInitiative(workspaceId, initiativeId);

  // Mutations are workspace+initiative scoped. The hook signatures require
  // string args; in the loading/404 branches we never invoke them, so falling
  // back to "" is safe.
  const ws = workspaceId ?? "";
  const id = initiativeId ?? "";
  const updateInitiative = useUpdateInitiative(ws, id);
  const deleteInitiative = useDeleteInitiative(ws);
  const addComment = useAddInitiativeComment(ws, id);
  const addAssignees = useAddAssignees(ws, id);
  const removeAssignee = useRemoveAssignee(ws, id);

  // Orchestrator-owned UI state.
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [kebabOpen, setKebabOpen] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showCompleteDialog, setShowCompleteDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  if (isLoading) {
    return <Skeleton />;
  }

  if (isError || !data?.initiative) {
    return <NotFound />;
  }

  const { initiative, kr, owner, comments, assignees } = data;

  // The hero requires a non-null endDate; the schema permits null (legacy
  // rows). Fall back to a stable far-future ISO so the due chip renders
  // gracefully rather than crashing on `new Date(null)`.
  const heroEndDate = initiative.endDate ?? "9999-12-31";

  // Diff-add / diff-remove against current assignees, mirroring the legacy
  // handler so cross-team self-assigns + the rail "Manage assignees" entry
  // both behave the same way.
  function handleAssigneeChange(nextIds: string[]) {
    const currentIds = new Set(assignees.map((a) => a.userId));
    const added = nextIds.filter((uid) => !currentIds.has(uid));
    const removed = Array.from(currentIds).filter((uid) => !nextIds.includes(uid));
    if (added.length > 0) {
      addAssignees.mutate(added, {
        onError: (err: unknown) =>
          toast.error((err as Error)?.message ?? "Failed to add assignee(s)"),
      });
    }
    for (const uid of removed) {
      removeAssignee.mutate(uid, {
        onError: (err: unknown) =>
          toast.error((err as Error)?.message ?? "Failed to remove assignee"),
      });
    }
  }

  async function handleMarkCompleted() {
    try {
      await updateInitiative.mutateAsync({ status: "completed" });
      setShowCompleteDialog(false);
      toast.success("Initiative marked as completed");
    } catch {
      toast.error("Failed to mark as completed");
    }
  }

  async function handleDelete() {
    try {
      await deleteInitiative.mutateAsync(id);
      setShowDeleteDialog(false);
      toast.success("Initiative deleted");
      setLocation("/initiatives");
    } catch {
      toast.error("Failed to delete initiative");
    }
  }

  async function handlePostComment(content: string) {
    try {
      await addComment.mutateAsync({ content });
    } catch {
      toast.error("Failed to post update");
    }
  }

  async function handlePostReply(parentCommentId: string, content: string) {
    try {
      await addComment.mutateAsync({ content, parentCommentId });
    } catch {
      toast.error("Failed to post reply");
    }
  }

  // Comment-delete is not yet wired server-side; child component declares the
  // prop but never invokes it. No-op stub satisfies the type contract.
  async function handleDeleteComment(_commentId: string) {
    return;
  }

  const currentUser = user
    ? { id: user.id, fullName: user.fullName, avatarUrl: user.avatarUrl }
    : { id: "", fullName: "", avatarUrl: null };

  return (
    <>
      <InitiativeHero
        initiative={{
          id: initiative.id,
          title: initiative.title,
          description: initiative.description ?? null,
          status: initiative.status as InitiativeStatusEnum,
          endDate: heroEndDate,
          // `blockerReason` lives on the schema row but isn't yet on the
          // client `Initiative` interface - same pattern used by
          // InitiativeRailSettings.
          blockerReason:
            (initiative as { blockerReason?: string | null }).blockerReason ?? null,
        }}
        kr={kr}
        owner={owner}
        assignees={assignees}
        onOpenAssigneePicker={() => setAssigneePickerOpen(true)}
        // Owner reassignment + KR slide-over are handled inside the rail
        // cards in v2; clicking the hero chip scrolls the relevant rail
        // card into view so the click has a discoverable purpose
        // (WCAG 4.1.2). Optional chaining keeps tests/SSR/missing-element
        // environments safe.
        onOpenOwnerPopover={() =>
          document
            .getElementById("initiative-rail-people")
            ?.scrollIntoView({ behavior: "smooth", block: "center" })
        }
        onOpenKrSlideOver={() =>
          document
            .getElementById("initiative-rail-kr")
            ?.scrollIntoView({ behavior: "smooth", block: "center" })
        }
        onOpenKebab={() => setKebabOpen(true)}
        driftPill={<InitiativeDriftPill workspaceId={ws} initiativeId={id} />}
      />

      <div className="grid grid-cols-12 gap-6 lg:gap-8 items-start">
        <div className="col-span-12 lg:col-span-9 space-y-4">
          <InitiativePaceSays workspaceId={ws} initiativeId={id} />
          {initiative.teamId && <InitiativeTasks initiativeId={id} teamId={initiative.teamId} title={initiative.title} />}
          <InitiativeComments
            workspaceId={ws}
            initiativeId={id}
            // Server hydrates each comment row with a `user` object, but the
            // client `InitiativeComment` interface (which uses string dates)
            // doesn't model that. The shared/schema CommentWithUser shape
            // expects `Date` createdAt, so route through `unknown`.
            comments={comments as unknown as CommentWithUser[]}
            currentUserId={user?.id ?? ""}
            currentUser={currentUser}
            onPost={handlePostComment}
            onPostReply={handlePostReply}
            onDelete={handleDeleteComment}
          />
          <InitiativeActions workspaceId={ws} initiativeId={id} />
          <InitiativeActivityTimeline workspaceId={ws} initiativeId={id} />
        </div>
        <InitiativeRail
          workspaceId={ws}
          initiativeId={id}
          onOpenAssigneePicker={() => setAssigneePickerOpen(true)}
        />
      </div>

      {/* Kebab menu - controlled via the hero's "More options" button. The
          trigger is hidden because InitiativeHero already renders the visible
          ⋯ button; this just gives Radix something to anchor the menu to. */}
      <DropdownMenu open={kebabOpen} onOpenChange={setKebabOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            style={{
              position: "fixed",
              top: TOPBAR_HEIGHT_PX,
              right: PAGE_RIGHT_PADDING_PX,
              width: 1,
              height: 1,
              opacity: 0,
              pointerEvents: "none",
            }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            className="gap-2 cursor-pointer"
            onClick={() => {
              setKebabOpen(false);
              setShowEditModal(true);
            }}
          >
            <Pencil size={14} />
            Edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="gap-2 cursor-pointer"
            onClick={() => {
              setKebabOpen(false);
              setShowCompleteDialog(true);
            }}
          >
            <CheckCircle2 size={14} className="text-(--steady)" />
            Mark as Completed
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="gap-2 cursor-pointer text-(--drift) focus:text-(--drift) focus:bg-(--drift-tint)"
            onClick={() => {
              setKebabOpen(false);
              setShowDeleteDialog(true);
            }}
          >
            <Trash2 size={14} />
            Delete Initiative
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Edit modal - title, description, due date, linked KR. Status /
          blocker reason are still edited inline via the rail Settings card;
          assignees via the hero avatar stack or rail "Manage assignees". */}
      <EditInitiativeModal
        open={showEditModal}
        onOpenChange={setShowEditModal}
        workspaceId={ws}
        initiativeId={id}
        initialTitle={initiative.title}
        initialDescription={initiative.description ?? null}
        initialEndDate={initiative.endDate ?? null}
        initialKrId={kr?.id ?? null}
      />

      {/* Mark complete confirm */}
      <AlertDialog open={showCompleteDialog} onOpenChange={setShowCompleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark as completed?</AlertDialogTitle>
            <AlertDialogDescription>
              This will set the initiative's status to Completed. You can change it back later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleMarkCompleted}
              className="bg-(--steady) hover:opacity-90"
            >
              Mark Completed
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirm */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this initiative?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the initiative, its comments, and its KR link. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-(--drift) hover:opacity-90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Assignee picker - triggered from the hero's avatar stack OR the
          rail "Manage assignees" button. Uses a Radix Dialog so the open
          animation and focus trap come for free. The previous approach
          mounted the legacy AssigneePicker (a Popover-with-Trigger) inside
          a centered fixed div, which forced users through a two-step
          "click pill → click pill again to actually open" interaction with
          no animation. The Dialog flow is one click + smooth open. */}
      <AssigneePickerDialog
        open={assigneePickerOpen}
        onOpenChange={setAssigneePickerOpen}
        workspaceId={ws}
        value={assignees}
        onChange={handleAssigneeChange}
      />
    </>
  );
}
