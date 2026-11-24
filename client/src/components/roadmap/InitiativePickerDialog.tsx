import { useState } from "react";
import { Link } from "wouter";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { useInitiatives } from "@/hooks/use-api";
import {
  useInitiativeDependencies,
  useCreateInitiativeDependency,
  type InitiativeDependency,
} from "@/hooks/use-initiative-dependencies";
import { wouldCreateCycle } from "@shared/dependency-cycle";

/**
 * Whether `fromId` may become a blocker of `toId` (edge from -> to): not
 * itself, not already linked in either direction, no cycle. The picker and
 * the roadmap's keyboard "Add a dependency" both offer only what passes; the
 * server checks self and cycle again on create.
 */
export function canLinkDependency(
  deps: InitiativeDependency[],
  fromId: string,
  toId: string,
): boolean {
  const linked = deps.some(
    (d) =>
      (d.fromInitiativeId === fromId && d.toInitiativeId === toId) ||
      (d.fromInitiativeId === toId && d.toInitiativeId === fromId),
  );
  return fromId !== toId && !linked && !wouldCreateCycle(deps, fromId, toId);
}

interface InitiativePickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The initiative for which we're adding an incoming dependency (the "blocked" side). */
  targetInitiativeId: string;
  workspaceId: string;
}

/**
 * Picker dialog that lets the user mark another initiative as a prerequisite
 * (blocker) for `targetInitiativeId`.
 *
 * Filters out:
 *  - Self (initiativeId === targetInitiativeId)
 *  - Already-linked initiatives in either direction
 *  - Options that would create a cycle (via the shared wouldCreateCycle BFS util)
 *
 * On successful link → closes the dialog.
 * On server error → keeps dialog open and shows inline error banner.
 */
export function InitiativePickerDialog({
  open,
  onOpenChange,
  targetInitiativeId,
  workspaceId,
}: InitiativePickerDialogProps) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const { data: initiativesData, isLoading: initiativesLoading } =
    useInitiatives(workspaceId);
  const { data: deps = [] } = useInitiativeDependencies(workspaceId);

  const createDep = useCreateInitiativeDependency(workspaceId);

  const allInitiatives = initiativesData?.initiatives ?? [];

  const available = allInitiatives.filter((i) =>
    canLinkDependency(deps, i.id, targetInitiativeId),
  );

  function handleSelect(pickedId: string) {
    if (pendingId) return; // guard against double-select during mutation
    setServerError(null);
    setPendingId(pickedId);
    createDep.mutate(
      { fromInitiativeId: pickedId, toInitiativeId: targetInitiativeId },
      {
        onSuccess: () => {
          setPendingId(null);
          onOpenChange(false);
        },
        onError: (err) => {
          setPendingId(null);
          setServerError(
            err instanceof Error
              ? err.message
              : "Failed to create dependency.",
          );
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPendingId(null);
          setServerError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="bg-card border-border text-foreground sm:max-w-md p-0 overflow-hidden"
        onKeyDown={(e) => {
          // cmdk's ArrowDown/Up navigation only works while focus is inside the
          // CommandInput. When the user Tabs to the Dialog's close (X) button,
          // arrows stop working. Forward arrow keys back to the input so keyboard
          // navigation stays usable from anywhere in the dialog.
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const input = e.currentTarget.querySelector<HTMLInputElement>("[cmdk-input]");
          if (!input || document.activeElement === input) return;
          e.preventDefault();
          input.focus();
          input.dispatchEvent(
            new KeyboardEvent("keydown", { key: e.key, bubbles: true }),
          );
        }}
      >
        <DialogHeader className="px-4 pt-4">
          <DialogTitle>Link a dependency</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Choose an initiative that must finish before this one can start.
          </DialogDescription>
        </DialogHeader>

        {/* Server error banner */}
        {serverError && (
          <div className="mx-4 mb-2 rounded-md border border-(--drift-rule) bg-(--drift-tint) px-3 py-2 text-sm text-(--drift)">
            {serverError}
          </div>
        )}

        <Command className="bg-transparent">
          <CommandInput
            placeholder="Search initiatives..."
            className="border-0 border-b border-border"
          />
          <CommandList className="max-h-72">
            {initiativesLoading ? (
              /* 4 skeleton rows while initiatives are loading */
              <div className="px-2 py-1 space-y-1">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 w-full rounded-md" />
                ))}
              </div>
            ) : available.length === 0 ? (
              /* Pace-voiced empty state */
              <CommandEmpty asChild>
                <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    No other initiatives to link yet. Dependencies tell Pace
                    what&apos;s blocking what - add another initiative to start
                    mapping the chain.
                  </p>
                  <Link
                    href="/initiatives"
                    className="text-sm font-medium text-primary hover:text-primary/80 transition-colors"
                    onClick={() => onOpenChange(false)}
                  >
                    New initiative →
                  </Link>
                </div>
              </CommandEmpty>
            ) : (
              <CommandGroup>
                {available.map((initiative) => {
                  const isPending = pendingId === initiative.id;
                  const isAnyPending = pendingId !== null;
                  const initials = (initiative.ownerName ?? "?")
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase();

                  return (
                    <CommandItem
                      key={initiative.id}
                      value={initiative.title}
                      disabled={isAnyPending}
                      onSelect={() => handleSelect(initiative.id)}
                      className="cursor-pointer"
                    >
                      <div className="flex flex-1 flex-col min-w-0">
                        <span className="text-sm truncate">
                          {initiative.title}
                        </span>
                        {initiative.primaryKrTitle && (
                          <span className="text-xs text-muted-foreground truncate">
                            {initiative.primaryKrTitle}
                          </span>
                        )}
                      </div>
                      <div className="ml-2 flex-shrink-0 flex items-center gap-1.5">
                        {isPending && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                        )}
                        <Avatar className="h-5 w-5">
                          {initiative.ownerAvatarUrl && (
                            <AvatarImage
                              src={initiative.ownerAvatarUrl}
                              alt={initiative.ownerName ?? ""}
                            />
                          )}
                          <AvatarFallback className="text-[9px]">
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
