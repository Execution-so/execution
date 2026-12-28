import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { tokens } from "@/lib/design-tokens";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { useInitiativeDependencies } from "@/hooks/use-initiative-dependencies";

interface RoadmapBarContextMenuProps {
  /** The initiative whose bar is being right-clicked. */
  initiativeId: string;
  /** Workspace ID - required for the deps query. */
  workspaceId: string;
  /** Whether the current user can edit this initiative (controls "Link as dependency…" disabled state). */
  canEdit: boolean;
  /** Called when the user clicks "Link as dependency…". Parent is responsible for opening InitiativePickerDialog. */
  onLinkDependency: () => void;
  /** Called on "Add a dependency": the next bar confirmed with Enter becomes the dependency. Disabled when !canEdit. */
  onAddDependency: () => void;
  /** Called when the user clicks "Edit…". */
  onEdit: () => void;
  /** Called when the user clicks "Open detail". */
  onOpenDetail: () => void;
  /** "Move to row…"; absent (no item) for a viewer, a sync-locked bar or a grouping with no row moves. */
  onMoveToRow?: () => void;
  /** The roadmap bar element - rendered as the context menu trigger (asChild). */
  children: React.ReactNode;
}

/**
 * Right-click context menu for a roadmap initiative bar.
 *
 * Wraps `children` (the bar) with a Radix ContextMenuTrigger so that a
 * right-click opens the menu without any visual change to the bar itself.
 *
 * Four items:
 *  - "Link as dependency…" - disabled when !canEdit
 *  - "Add a dependency" (keyboard: pick the next bar) - disabled when !canEdit
 *  - "Edit…" - always enabled
 *  - "Open detail" - always enabled
 *
 * A count header ("BLOCKS N · BLOCKED BY M") is rendered above the items only
 * when the initiative has existing dependencies in either direction. This gives
 * a quick glance at the current dependency state without opening the full
 * detail page.
 */
export function RoadmapBarContextMenu({
  initiativeId,
  workspaceId,
  canEdit,
  onLinkDependency,
  onAddDependency,
  onEdit,
  onOpenDetail,
  onMoveToRow,
  children,
}: RoadmapBarContextMenuProps) {
  const { data: deps = [] } = useInitiativeDependencies(workspaceId);

  // Edges where this initiative is the "blocks" side (from → something).
  const blocksCount = deps.filter(
    (d) => d.fromInitiativeId === initiativeId,
  ).length;

  // Edges where this initiative is the "blocked by" side (something → to).
  const blockedByCount = deps.filter(
    (d) => d.toInitiativeId === initiativeId,
  ).length;

  const hasDeps = blocksCount > 0 || blockedByCount > 0;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        // Radix treats a release over an item as a selection. The opening
        // right click can land on the first item as the menu animates in.
        onPointerUpCapture={(event) => {
          if (event.button === 2) event.preventDefault();
        }}
        style={{
          background: tokens.bg.elevated,
          border: `1px solid ${tokens.border.default}`,
          color: tokens.fg[1],
          minWidth: "180px",
        }}
      >
        {/* Dependency count header - only when this initiative has any deps */}
        {hasDeps && (
          <>
            <div
              className="px-2 py-1.5 text-[10px] font-mono tracking-widest select-none"
              style={{ color: tokens.fg[4] }}
            >
              {blocksCount > 0 && (
                <span>
                  BLOCKS {blocksCount}
                </span>
              )}
              {blocksCount > 0 && blockedByCount > 0 && (
                <span style={{ color: tokens.fg[4] }}> · </span>
              )}
              {blockedByCount > 0 && (
                <span>
                  BLOCKED BY {blockedByCount}
                </span>
              )}
            </div>
            <ContextMenuSeparator />
          </>
        )}

        <ContextMenuItem
          disabled={!canEdit}
          onSelect={onLinkDependency}
          className="cursor-pointer"
        >
          Link as dependency…
        </ContextMenuItem>

        <ContextMenuItem
          disabled={!canEdit}
          onSelect={onAddDependency}
          className="cursor-pointer"
        >
          {roadmapCopy.keyboard.addDependency}
        </ContextMenuItem>

        {onMoveToRow && (
          <ContextMenuItem onSelect={onMoveToRow} className="cursor-pointer">
            {roadmapCopy.rowMove.menuItem}
          </ContextMenuItem>
        )}

        <ContextMenuItem onSelect={onEdit} className="cursor-pointer">
          Edit…
        </ContextMenuItem>

        <ContextMenuItem onSelect={onOpenDetail} className="cursor-pointer">
          Open detail
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
