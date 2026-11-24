/**
 * The Share button over pull requests by Key Result, and its dialog: make a
 * link to the list as it stands, copy it, and revoke the links still live.
 * Spec: docs/superpowers/specs/2026-11-11-the-bridge.md
 *
 * The server sends a link's token once, in the answer to "create", and keeps
 * only its hash. So the link exists in this component's memory and nowhere
 * else: closing the dialog forgets it.
 */

import { useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";
import { useSharedReports } from "@/hooks/use-github-app";
import { SHARE_DAYS, SHARE_MAX_LIVE, SHARED_REPORT_PATH } from "@shared/shared-report";

const copy = commitMappingsCopy.pullRequests.share;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** The address a token opens. After the "#", so no server, proxy or Referer header ever sees the token. */
export const sharedReportLink = (token: string) => `${window.location.origin}${SHARED_REPORT_PATH}#${token}`;

export function ShareReport() {
  const [open, setOpen] = useState(false);
  const { links, create, revoke } = useSharedReports(open);
  const link = create.data ? sharedReportLink(create.data.token) : null;

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) create.reset();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link!);
      toast.success(copy.copied);
    } catch {
      toast.error(copy.copyFailed);
    }
  };

  const revokeLink = (id: string) =>
    revoke.mutate(id, {
      // The link on screen is dead once its row is gone, so it leaves the screen too.
      onSuccess: () => {
        if (create.data?.id === id) create.reset();
      },
      onError: () => toast.error(copy.revokeFailed),
    });

  return (
    <>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setOpen(true)}>
        {copy.open}
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent data-testid="share-report">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.text(SHARE_DAYS)}</DialogDescription>
          <p className="caption">{copy.shows}</p>

          {link ? (
            <div className="field">
              <label className="label" htmlFor="share-report-link">
                {copy.linkLabel}
              </label>
              {/* ph-no-capture: analytics and session replay skip this element. */}
              <input
                id="share-report-link"
                className="input ph-no-capture"
                readOnly
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <p className="caption mt-2">{copy.once}</p>
              <div>
                <button type="button" className="btn btn-ink btn-sm mt-3" onClick={copyLink}>
                  {copy.copy}
                </button>
              </div>
            </div>
          ) : (
            <div>
              {create.isError && (
                <div className="alert-drift mb-3" role="alert">
                  {create.error.message === "limit" ? copy.limit(SHARE_MAX_LIVE) : copy.failed}
                </div>
              )}
              <button
                type="button"
                className="btn btn-ink btn-sm"
                onClick={() => create.mutate()}
                disabled={create.isPending}
                aria-busy={create.isPending}
              >
                {create.isPending ? copy.creating : copy.create}
              </button>
            </div>
          )}

          <section aria-labelledby="share-report-live">
            <div className="rulehead">
              <h3 id="share-report-live">{copy.liveHeading}</h3>
            </div>
            {links.isError && (
              <div className="alert-drift" role="alert">
                {copy.listFailed}
              </div>
            )}
            {links.data?.length === 0 && <p className="caption">{copy.none}</p>}
            {links.data && links.data.length > 0 && (
              <ul className="card overflow-hidden">
                {links.data.map((made) => (
                  <li key={made.id} className="row items-center first:border-t-0" data-testid="share-report-live-link">
                    <span className="min-w-0 flex-1 text-(length:--step--1) text-(--ink-2)">
                      {copy.row(made.sharedBy, day(made.createdAt), day(made.expiresAt))}
                    </span>
                    <button
                      type="button"
                      className="btn btn-line btn-sm"
                      aria-label={copy.revokeLabel(made.sharedBy, day(made.createdAt))}
                      onClick={() => revokeLink(made.id)}
                      disabled={revoke.isPending}
                    >
                      {copy.revoke}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </DialogContent>
      </Dialog>
    </>
  );
}
