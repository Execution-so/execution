import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useUpdateInitiative,
  useWorkspaceKeyResults,
  useLinkInitiativeKR,
  useUnlinkInitiativeKR,
  useInitiatives,
  type KeyResultWithContext,
} from "@/hooks/use-api";
import {
  useInitiativeDependencies,
  useDeleteInitiativeDependency,
} from "@/hooks/use-initiative-dependencies";
import { InitiativePickerDialog } from "@/components/roadmap/InitiativePickerDialog";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  initiativeId: string;
  initialTitle: string;
  initialDescription: string | null;
  initialEndDate: string | null;
  initialKrId: string | null;
  /** When false, hides the dependency × buttons and "Link as dependency…" button. Defaults to true. */
  canEdit?: boolean;
}

const TITLE_MIN = 2;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;

function toDateInputValue(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

function groupByPlanThenObjective(
  krs: KeyResultWithContext[],
): Map<string, Map<string, KeyResultWithContext[]>> {
  const byPlan = new Map<string, Map<string, KeyResultWithContext[]>>();
  for (const kr of krs) {
    const planMap = byPlan.get(kr.planName) ?? new Map();
    const list = planMap.get(kr.objectiveTitle) ?? [];
    list.push(kr);
    planMap.set(kr.objectiveTitle, list);
    byPlan.set(kr.planName, planMap);
  }
  return byPlan;
}

export function EditInitiativeModal({
  open,
  onOpenChange,
  workspaceId,
  initiativeId,
  initialTitle,
  initialDescription,
  initialEndDate,
  initialKrId,
  canEdit = true,
}: Props) {
  const updateInitiative = useUpdateInitiative(workspaceId, initiativeId);
  const linkKr = useLinkInitiativeKR(workspaceId, initiativeId);
  const unlinkKr = useUnlinkInitiativeKR(workspaceId, initiativeId);

  const { data: krsData } = useWorkspaceKeyResults(workspaceId);
  const keyResults = krsData?.keyResults ?? [];

  // Dependency data for the Dependencies section.
  const { data: allDeps = [] } = useInitiativeDependencies(workspaceId);
  const { data: initiativesData } = useInitiatives(workspaceId);
  const allInitiatives = initiativesData?.initiatives ?? [];
  const deleteDep = useDeleteInitiativeDependency(workspaceId);

  // Picker state for "Link as dependency…"
  const [depPickerOpen, setDepPickerOpen] = useState(false);

  // This initiative blocks these (FROM = initiativeId).
  const blocksDeps = allDeps.filter((d) => d.fromInitiativeId === initiativeId);
  // This initiative is blocked by these (TO = initiativeId).
  const blockedByDeps = allDeps.filter((d) => d.toInitiativeId === initiativeId);

  function getInitiativeTitle(id: string): string {
    return allInitiatives.find((i) => i.id === id)?.title ?? id;
  }

  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription ?? "");
  const [endDate, setEndDate] = useState(toDateInputValue(initialEndDate));
  const [krId, setKrId] = useState<string>(initialKrId ?? "");

  // Re-hydrate state on every open so values reflect any inline edits made
  // since the modal was last closed (rail Settings card, hero, etc.).
  useEffect(() => {
    if (open) {
      setTitle(initialTitle);
      setDescription(initialDescription ?? "");
      setEndDate(toDateInputValue(initialEndDate));
      setKrId(initialKrId ?? "");
    }
  }, [open, initialTitle, initialDescription, initialEndDate, initialKrId]);

  const trimmedTitle = title.trim();
  const trimmedDescription = description.trim();
  const titleValid =
    trimmedTitle.length >= TITLE_MIN && trimmedTitle.length <= TITLE_MAX;
  const descriptionValid = trimmedDescription.length <= DESCRIPTION_MAX;
  // KR is required by API contract - every initiative must link to exactly
  // one Key Result. Block save if cleared.
  const krValid = krId.trim().length > 0;
  const dirty =
    trimmedTitle !== initialTitle.trim() ||
    trimmedDescription !== (initialDescription ?? "").trim() ||
    endDate !== toDateInputValue(initialEndDate) ||
    krId !== (initialKrId ?? "");
  const isPending =
    updateInitiative.isPending || linkKr.isPending || unlinkKr.isPending;
  const canSubmit =
    titleValid && descriptionValid && krValid && dirty && !isPending;

  async function handleSave() {
    if (!canSubmit) return;
    try {
      // PATCH the initiative row first (title/description/endDate). Run KR
      // re-link sequentially after - the unlink/link endpoints don't accept
      // those scalar fields, and we want a single optimistic invalidate on
      // success rather than two interleaved ones.
      const fieldChanges: { title?: string; description?: string; endDate?: string } = {};
      if (trimmedTitle !== initialTitle.trim()) fieldChanges.title = trimmedTitle;
      if (trimmedDescription !== (initialDescription ?? "").trim())
        fieldChanges.description = trimmedDescription;
      if (endDate !== toDateInputValue(initialEndDate))
        fieldChanges.endDate = endDate;
      if (Object.keys(fieldChanges).length > 0) {
        await updateInitiative.mutateAsync(fieldChanges);
      }

      if (krId !== (initialKrId ?? "")) {
        // Unlink-then-link sequence. The API enforces exactly-one-KR per
        // initiative, so swapping requires both steps. If the link step
        // fails after the unlink succeeds, the initiative ends up with no
        // KR - we surface a specific error so the user knows to re-pick.
        if (initialKrId) {
          await unlinkKr.mutateAsync(initialKrId);
        }
        try {
          await linkKr.mutateAsync(krId);
        } catch (err) {
          toast.error(
            "Couldn't link new Key Result - initiative is now unlinked. Please re-pick.",
          );
          throw err;
        }
      }

      toast.success("Initiative updated");
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error)?.message ?? "Couldn't save changes");
    }
  }

  const groupedKrs = groupByPlanThenObjective(keyResults);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border text-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit initiative</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Update title, description, due date, or the linked Key Result.
            Status, owner, and assignees are still edited inline on the page.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="edit-initiative-title">Title</Label>
            <Input
              id="edit-initiative-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={TITLE_MAX}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-initiative-description">Description</Label>
            <Textarea
              id="edit-initiative-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              maxLength={DESCRIPTION_MAX}
              placeholder="What's the bet? Why now? What does done look like?"
            />
            <div className="text-xs text-muted-foreground text-right">
              {trimmedDescription.length} / {DESCRIPTION_MAX}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-initiative-due-date">Due date</Label>
              <Input
                id="edit-initiative-due-date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-initiative-kr">Linked Key Result</Label>
              <Select value={krId} onValueChange={setKrId}>
                <SelectTrigger id="edit-initiative-kr" aria-label="Linked Key Result">
                  <SelectValue placeholder="Pick a Key Result" />
                </SelectTrigger>
                <SelectContent>
                  {Array.from(groupedKrs.entries()).map(([planName, byObjective]) => (
                    <SelectGroup key={planName}>
                      <SelectLabel className="text-xs text-muted-foreground">
                        {planName}
                      </SelectLabel>
                      {Array.from(byObjective.entries()).flatMap(([objTitle, krs]) =>
                        krs.map((kr) => (
                          <SelectItem key={kr.id} value={kr.id}>
                            <span className="text-sm">{kr.title}</span>
                            <span className="block text-xs text-muted-foreground truncate">
                              {objTitle}
                            </span>
                          </SelectItem>
                        )),
                      )}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Dependencies section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Dependencies</Label>
              {(blocksDeps.length > 0 && blockedByDeps.length > 0) && (
                <span className="text-[10px] font-mono tracking-widest text-muted-foreground select-none">
                  BLOCKS {blocksDeps.length} · BLOCKED BY {blockedByDeps.length}
                </span>
              )}
            </div>

            {blocksDeps.length === 0 && blockedByDeps.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">No dependencies yet.</p>
            ) : (
              <div className="space-y-1">
                {blockedByDeps.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-mono tracking-widest text-muted-foreground uppercase">
                      Blocked by
                    </p>
                    {blockedByDeps.map((dep) => (
                      <div
                        key={dep.id}
                        className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-1.5"
                      >
                        <span className="text-xs text-muted-foreground truncate flex-1">
                          {getInitiativeTitle(dep.fromInitiativeId)}
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            aria-label="Remove dependency"
                            className="shrink-0 text-muted-foreground hover:text-(--drift) transition-colors"
                            onClick={() =>
                              deleteDep.mutate({
                                depId: dep.id,
                                toInitiativeId: dep.toInitiativeId,
                              })
                            }
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {blocksDeps.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-mono tracking-widest text-muted-foreground uppercase">
                      Blocks
                    </p>
                    {blocksDeps.map((dep) => (
                      <div
                        key={dep.id}
                        className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-1.5"
                      >
                        <span className="text-xs text-muted-foreground truncate flex-1">
                          {getInitiativeTitle(dep.toInitiativeId)}
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            aria-label="Remove dependency"
                            className="shrink-0 text-muted-foreground hover:text-(--drift) transition-colors"
                            onClick={() =>
                              deleteDep.mutate({
                                depId: dep.id,
                                toInitiativeId: dep.toInitiativeId,
                              })
                            }
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {canEdit && (
              <>
                <button
                  type="button"
                  className="text-xs text-primary hover:text-primary/80 transition-colors"
                  onClick={() => setDepPickerOpen(true)}
                >
                  Link as dependency…
                </button>

                <InitiativePickerDialog
                  open={depPickerOpen}
                  onOpenChange={setDepPickerOpen}
                  targetInitiativeId={initiativeId}
                  workspaceId={workspaceId}
                />
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
          >
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={!canSubmit}>
            {isPending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
