import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { useRoadmapShare } from "@/hooks/use-roadmap-share";
import { roadmapCopy } from "@/lib/copy/roadmap";
import type { SavedRoadmap } from "@shared/roadmaps";
import { SHARED_ROADMAP_PATH } from "@shared/shared-roadmap";
import type { AutosaveStatus } from "./use-roadmap-autosave";

const copy = roadmapCopy.share;

/**
 * The Share button and its dialog. The server keeps only a hash, so the link
 * exists in this component's memory right after it is made and nowhere else.
 */
export function RoadmapSharePanel({
  roadmap,
  canEdit,
  saveStatus,
  teamScoped,
}: {
  roadmap: SavedRoadmap;
  canEdit: boolean;
  saveStatus: AutosaveStatus;
  teamScoped: boolean;
}) {
  const { currentWorkspace } = useAuth();
  const { state, turnOn, turnOff } = useRoadmapShare(currentWorkspace?.id ?? "", roadmap.id);
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [ask, setAsk] = useState<null | "off" | "new">(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // After Keep it, focus goes back to the button that opened the second step.
  const offBtn = useRef<HTMLButtonElement>(null);
  const newBtn = useRef<HTMLButtonElement>(null);
  const back = useRef<null | "off" | "new">(null);
  useEffect(() => {
    if (ask === null && back.current) {
      (back.current === "off" ? offBtn : newBtn).current?.focus();
      back.current = null;
    }
  }, [ask]);

  const isOn = state?.shared ?? roadmap.shared;
  const owner = roadmap.config.groupBy === "owner";
  const unsaved = saveStatus === "saving" || saveStatus === "error";
  const link = token ? `${window.location.origin}${SHARED_ROADMAP_PATH}#${token}` : null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await fn();
      setAsk(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const makeLink = () => run(async () => setToken((await turnOn()).token));
  const stop = () =>
    run(async () => {
      await turnOff();
      setToken(null);
    });

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setAsk(null);
      setFailed(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link!);
      toast.success(copy.copied);
    } catch {
      toast.error(copy.copyFailed);
    }
  };

  const blocked = busy || unsaved || owner;
  const note = owner ? copy.ownerRefusal : saveStatus === "saving" ? copy.saving : saveStatus === "error" ? copy.saveFailed : null;

  return (
    <>
      <button type="button" className="btn btn-line btn-sm" data-testid="roadmap-share" onClick={() => setOpen(true)}>
        {isOn ? copy.openOn : copy.open}
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent data-testid="roadmap-share-dialog">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{isOn ? copy.onLine : copy.offLine}</DialogDescription>
          {teamScoped && <p className="caption">{copy.teamScoped}</p>}
          {canEdit && note && <p className="caption">{note}</p>}
          {!canEdit && <p className="caption">{copy.viewerOnly}</p>}
          {failed && (
            <div className="alert-drift" role="alert">
              {copy.failed}
            </div>
          )}

          {canEdit && !isOn && (
            <div>
              <button
                type="button"
                className="btn btn-ink btn-sm"
                onClick={makeLink}
                disabled={blocked}
                aria-busy={busy}
              >
                {busy ? copy.turningOn : copy.turnOn}
              </button>
            </div>
          )}

          {canEdit && isOn && link && (
            <div className="field">
              <label className="label" htmlFor="roadmap-share-link">
                {copy.linkLabel}
              </label>
              {/* ph-no-capture: analytics and session replay skip this element. */}
              <input
                id="roadmap-share-link"
                className="input ph-no-capture"
                readOnly
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <p className="caption mt-2">{copy.once}</p>
              <div>
                <button type="button" autoFocus className="btn btn-ink btn-sm mt-3" onClick={copyLink}>
                  {copy.copy}
                </button>
              </div>
            </div>
          )}
          {canEdit && isOn && !link && <p className="caption">{copy.laterOn}</p>}

          {canEdit && isOn && !ask && (
            <div className="flex flex-wrap gap-2">
              <button ref={newBtn} type="button" className="btn btn-line btn-sm" disabled={blocked} onClick={() => setAsk("new")}>
                {copy.newLink}
              </button>
              <button ref={offBtn} type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => setAsk("off")}>
                {copy.turnOff}
              </button>
            </div>
          )}
          {canEdit && isOn && ask && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="caption w-full">{copy.confirmLine}</p>
              <button
                type="button"
                className="btn btn-line btn-sm text-(--drift)"
                disabled={busy || (ask === "new" && unsaved)}
                onClick={ask === "off" ? stop : makeLink}
              >
                {ask === "off" ? copy.confirmOff : copy.newLink}
              </button>
              <button
                type="button"
                autoFocus
                className="btn btn-line btn-sm"
                onClick={() => {
                  back.current = ask;
                  setAsk(null);
                }}
              >
                {copy.keep}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
