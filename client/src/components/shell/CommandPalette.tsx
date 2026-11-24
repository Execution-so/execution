/**
 * ⌘K command palette.
 *
 * Three groups: NAVIGATION (sidebar routes), PACE (chat / insights feed),
 * and entity sections (initiatives / plans / teams) that lazy-load on first
 * palette open via /api/workspaces/:id/search-index.
 *
 * Mobile note: ships desktop-only for v1. Below 640px, the cmdk-Dialog
 * falls back to its built-in centered-modal behavior. A vaul-based
 * full-screen Drawer is on the backlog - the topbar kbd-hint is already
 * `hidden md:flex` so mobile users won't see the discoverability cue
 * anyway (they discover via FirstTimeTour Task 5).
 */
import { type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { tokens } from "@/lib/design-tokens";
import { shellCopy } from "@/lib/copy/shell";
import { navActionsFor, PACE_ACTIONS } from "./command-palette-actions";
import { useSearchIndex } from "@/hooks/use-search-index";
import { usePace } from "@/layouts/AppLayout";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The workspace's plan, so the palette lists the pages the sidebar does. */
  features?: Record<string, boolean>;
}

export function CommandPalette({ open, onOpenChange, features }: Props) {
  const [, setLocation] = useLocation();
  const { openChat } = usePace();
  // Only fetch when palette opens; cached 5 min via React Query staleTime.
  const { data: indexData, isError } = useSearchIndex(open);
  const index = indexData?.data;

  const close = () => onOpenChange(false);

  /**
   * Closes the palette FIRST so it unmounts before the route transition,
   * then navigates. Order matters - otherwise there's a frame of palette-
   * still-visible flicker.
   */
  const goTo = (href: string) => {
    close();
    setLocation(href);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder={shellCopy.commandPalette.placeholder} />
      <CommandList>
        <CommandEmpty>{shellCopy.commandPalette.emptyText}</CommandEmpty>

        <CommandGroup heading={shellCopy.commandPalette.groups.navigation}>
          {navActionsFor(features).map((action) => {
            const Icon = action.icon;
            return (
              <CommandItem
                key={action.id}
                // Including href in the value lets cmdk match path fragments too.
                value={`${action.label} ${action.href}`}
                onSelect={() => goTo(action.href)}
              >
                <Icon size={14} />
                <span>{action.label}</span>
              </CommandItem>
            );
          })}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading={shellCopy.commandPalette.groups.pace}>
          {(() => {
            const ChatIcon = PACE_ACTIONS[0].icon;
            return (
              <CommandItem
                value="open pace chat"
                onSelect={() => {
                  close();
                  openChat();
                }}
              >
                <ChatIcon size={14} />
                <span>{shellCopy.commandPalette.actions.openChat}</span>
              </CommandItem>
            );
          })()}
          {(() => {
            const InsightsIcon = PACE_ACTIONS[1].icon;
            const href = PACE_ACTIONS[1].href!;
            return (
              <CommandItem
                value="view insights feed"
                onSelect={() => goTo(href)}
              >
                <InsightsIcon size={14} />
                <span>{shellCopy.commandPalette.actions.viewInsights}</span>
              </CommandItem>
            );
          })()}
        </CommandGroup>

        {/* Entity sections - only render when search-index loads successfully
            and the section has items. Avoids empty-section flicker. */}
        {index && (
          <>
            <EntitySearchSection
              heading={shellCopy.commandPalette.groups.initiatives}
              items={index.initiatives}
              truncated={index.truncated.initiatives}
              getLabel={(i) => i.title}
              onSelect={(i) => goTo(`/initiatives/${i.id}`)}
            />
            <EntitySearchSection
              heading={shellCopy.commandPalette.groups.plans}
              items={index.plans}
              truncated={index.truncated.plans}
              getLabel={(p) => p.name}
              onSelect={(p) => goTo(`/plans/${p.id}`)}
            />
            <EntitySearchSection
              heading={shellCopy.commandPalette.groups.teams}
              items={index.teams}
              truncated={index.truncated.teams}
              getLabel={(t) => t.name}
              onSelect={() => goTo(`/settings?section=teams`)}
              renderLeft={(t) =>
                t.color ? (
                  <span
                    aria-hidden
                    className="w-2 h-2 rounded-full inline-block"
                    style={{ background: t.color }}
                  />
                ) : null
              }
            />
          </>
        )}

        {/* Aria-live polite hint on fetch failure. Never toast on top of a
            transient overlay - that's awful UX. */}
        {isError && (
          <div
            aria-live="polite"
            style={{
              padding: "8px 12px",
              color: tokens.fg[4],
              font: '500 11px/1.4 "JetBrains Mono", monospace',
            }}
          >
            Couldn't load search index - try ⌘K again in a moment.
          </div>
        )}
      </CommandList>
    </CommandDialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helper: DRY the "heading + map + truncated-note + separator" pattern
// across initiatives / plans / teams sections. Generic over the item shape.
// ─────────────────────────────────────────────────────────────────────────────

interface EntitySearchSectionProps<T extends { id: string }> {
  heading: string;
  items: T[];
  truncated: boolean;
  getLabel: (item: T) => string;
  onSelect: (item: T) => void;
  /** Optional left-side decoration (e.g. team color dot). */
  renderLeft?: (item: T) => ReactNode;
}

function EntitySearchSection<T extends { id: string }>({
  heading,
  items,
  truncated,
  getLabel,
  onSelect,
  renderLeft,
}: EntitySearchSectionProps<T>) {
  if (items.length === 0) return null;
  return (
    <>
      <CommandSeparator />
      <CommandGroup heading={heading}>
        {items.map((item) => (
          <CommandItem
            key={item.id}
            value={getLabel(item)}
            onSelect={() => onSelect(item)}
          >
            {renderLeft?.(item)}
            <span>{getLabel(item)}</span>
          </CommandItem>
        ))}
        {truncated && (
          // Render as a plain div outside cmdk's CommandItem tree so arrow-key
          // navigation skips it entirely. cmdk's `disabled` prop blocks
          // onSelect but not focus traversal, which would force users to
          // press ↓ twice to escape this informational row.
          <div
            role="note"
            aria-live="polite"
            style={{
              padding: "6px 8px",
              color: tokens.fg[4],
              font: '500 11px/1.4 "JetBrains Mono", monospace',
            }}
          >
            Showing first {items.length}. Refine query for more.
          </div>
        )}
      </CommandGroup>
    </>
  );
}
