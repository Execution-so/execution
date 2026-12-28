import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { PublicRoadmap } from "@shared/shared-roadmap";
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
  const [includeDrafts, setDrafts] = useState(false);
  const preview = useQuery<{ view: PublicRoadmap; stamp: string }>({
    queryKey: ["roadmapPreview", currentWorkspace?.id, roadmap.id, roadmap.revision, includeDrafts],
    enabled: open && canEdit && !owner && !unsaved && (!isOn || ask === "new"),
    staleTime: 0,
    retry: false,
    queryFn: async () =>
      (
        await (
          await apiRequest(
            "GET",
            `/api/workspaces/${currentWorkspace?.id}/roadmaps/${roadmap.id}/share/preview?drafts=${includeDrafts}`,
          )
        ).json()
      ).data,
  });
  const projection = preview.data?.view;
  const entries =
    projection?.status === "ok"
      ? projection.viewType === "timeline"
        ? projection.rows.flatMap((row) => row.initiatives.map((i) => ({ ...i, row: row.title })))
        : projection.cards.map((i) => ({ ...i, row: "" }))
      : [];
  const makeLink = () =>
    run(async () => {
      if (!preview.data || preview.isFetching) return;
      try {
        setToken((await turnOn({ stamp: preview.data.stamp, includeDrafts })).token);
      } catch (e) {
        void preview.refetch();
        throw e;
      }
    });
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
      setDrafts(false);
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
  const noPreview = preview.isFetching || preview.isError || projection?.status !== "ok";
  const note = owner ? copy.ownerRefusal : saveStatus === "saving" ? copy.saving : saveStatus === "error" ? copy.saveFailed : null;

  return (
    <>
      <button type="button" className="btn btn-line btn-sm" data-testid="roadmap-share" onClick={() => setOpen(true)}>
        {isOn ? copy.openOn : copy.open}
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="roadmap-share-dialog">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{state?.needsReview ? "This older link is inactive. An editor can review the contents and generate a new link." : isOn ? copy.onLine : copy.offLine}</DialogDescription>
          {teamScoped && <p className="caption">{copy.teamScoped}</p>}
          {canEdit && !owner && !unsaved && (!isOn || ask === "new") && (
            <div className="grid gap-2">
              <p className="caption">Anyone with the link can read the items below. Personal filters do not apply. Private and archived plans stay hidden.</p>
              <label className="flex items-center gap-2"><input type="checkbox" checked={includeDrafts} onChange={e=>setDrafts(e.target.checked)} />Include draft plans</label>
              {preview.isFetching ? <p role="status">Checking the public view…</p> : preview.isError ?
                <p role="alert">{preview.error.message.replace(/^\d+: /,"")} <button className="btn btn-line" onClick={()=>preview.refetch()}>Reload preview</button></p> :
                projection?.status === "ok" && <>
                  <strong className="break-words">{projection.workspaceName} · {projection.name} · {entries.length} visible</strong>
                  <ul className="max-h-52 overflow-auto divide-y divide-(--rule) ph-no-capture">
                    {entries.map(i=><li key={i.key} className="py-2 break-words">{i.title}
                      <p className="caption">{[i.row, i.keyResultTitle, i.team===null?"":projection.teams[i.team]?.name, i.status.replaceAll("_"," "), i.startDate+" to "+i.endDate, i.progress===null?"":i.progress+"%"].filter((s,j,a)=>s&&a.indexOf(s)===j).join(" · ")}</p>
                    </li>)}
                  </ul>
                  {projection.viewType==="timeline" && projection.dependencies.length>0 &&
                    <details className="caption"><summary>Visible dependencies · {projection.dependencies.length}</summary>
                      {projection.dependencies.map((edge,index)=><p key={index}>{entries.find(i=>i.key===edge.from)?.title} → {entries.find(i=>i.key===edge.to)?.title}</p>)}
                    </details>}
                  <p className="caption">Titles, dates, status and visible dependencies update live. Only reviewed work can appear. Make a new link after changing grouping, color or progress display, or to include more items.</p>
                </>}
            </div>
          )}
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
                disabled={blocked || noPreview}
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
          {canEdit && isOn && !link && !state?.needsReview && <p className="caption">{copy.laterOn}</p>}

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
                disabled={busy || (ask === "new" && (blocked || noPreview))}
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
