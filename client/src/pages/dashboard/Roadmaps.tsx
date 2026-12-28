/**
 * /roadmap: the saved roadmaps of a workspace. The built-in "All initiatives"
 * row is first. An editor and up creates, renames, duplicates and deletes; a
 * viewer only reads (the server answers writes 403).
 */
import { useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { format } from "date-fns";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { usePersonalViews } from "@/hooks/use-roadmap-planning";
import { useAuth } from "@/context/AuthContext";
import { useDeleteRoadmap, useDuplicateRoadmap, useRoadmaps, type SavedRoadmap } from "@/hooks/use-roadmaps";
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RoadmapTemplatePicker } from "@/components/roadmap/RoadmapTemplatePicker";
import { roadmapCopy } from "@/lib/copy/roadmap";

const copy = roadmapCopy.list;
const day = (iso: string) => format(new Date(iso), "d MMM yyyy");

export default function Roadmaps() {
  const { currentWorkspace } = useAuth();
  const canEdit = !!currentWorkspace?.role && currentWorkspace.role !== "viewer";
  const [, setLocation] = useLocation();
  const q = useRoadmaps();
  const {list}=usePersonalViews();
  const duplicate = useDuplicateRoadmap();
  const remove = useDeleteRoadmap();
  const [deleting, setDeleting] = useState<SavedRoadmap | null>(null);
  const [picking, setPicking] = useState(false);
  const h1 = useRef<HTMLHeadingElement>(null);

  const rows = q.data?.pages.flatMap((p) => p.roadmaps) ?? [];
  const first = q.data?.pages[0];
  const h = copy.headers;

  return (
    <div>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow mb-2">{copy.eyebrow}</div>
          <h1 ref={h1} tabIndex={-1}>
            {first ? copy.headline(first.total, first.initiativeCount) : roadmapCopy.page.crumb}
          </h1>
        </div>
        {canEdit && (
          <button type="button" className="btn btn-ink" onClick={() => setPicking(true)}>
            {copy.newRoadmap}
          </button>
        )}
      </header>

      <nav aria-label="Planning and personal views" className="flex flex-wrap gap-2 mb-5">
        <Link href="/roadmap/planning" className="btn btn-line">
          Priorities and milestones
        </Link>
        <Link href="/roadmap/default?mine=1" className="btn btn-line">
          My work
        </Link>
        {list.data?.map((v) => (
          <Link
            key={v.id}
            className="btn btn-line max-w-full truncate"
            href={`/roadmap/${v.roadmapId}?personal=${v.id}`}
          >
            {v.name}
          </Link>
        ))}
      </nav>
      <div data-testid="roadmaps-region" aria-busy={q.isLoading}>
        {q.isLoading && (
          <div className="card">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="row skel" style={{ height: 52 }} />
            ))}
          </div>
        )}

        {q.isError && !q.data && (
          <div className="alert-drift">
            <p>{copy.error}</p>
            <button type="button" className="btn btn-line btn-sm mt-2" onClick={() => q.refetch()}>
              {copy.retry}
            </button>
          </div>
        )}

        {q.data && (
          <div className="card tbl">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th text-left">{h.name}</th>
                  <th className="th text-left">{h.view}</th>
                  <th className="th text-left hidden md:table-cell">{h.groupedBy}</th>
                  <th className="th text-left hidden md:table-cell">{h.createdBy}</th>
                  <th className="th text-left hidden md:table-cell">{h.updated}</th>
                  {canEdit && <th className="th" aria-label={h.actions} />}
                </tr>
              </thead>
              <tbody className="divide-y divide-(--rule)">
                {rows.map((r) => (
                  <tr key={r.id} data-testid="roadmap-row">
                    <td className="p-0">
                      <Link
                        href={`/roadmap/${r.id}`}
                        className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-3 font-medium text-(--ink-1)"
                      >
                        {r.name}
                        {r.isBuiltIn && <span className="stamp stamp-quiet">{copy.builtIn}</span>}
                        {r.shared && <span className="stamp stamp-accent">{roadmapCopy.share.tag}</span>}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-(--ink-2)">{copy.views[r.viewType]}</td>
                    <td className="hidden md:table-cell px-4 py-3 text-(--ink-2)">
                      {r.viewType === "timeline" ? copy.groupBy[r.config.groupBy] : copy.none}
                    </td>
                    <td className="hidden md:table-cell px-4 py-3 text-(--ink-2)">
                      {r.createdBy?.fullName ?? copy.none}
                    </td>
                    <td className="hidden md:table-cell px-4 py-3">
                      <span className="mono text-(length:--step--1)">{day(r.updatedAt)}</span>
                    </td>
                    {canEdit && (
                      <td className="px-2 py-1 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="btn btn-line btn-sm min-h-11 min-w-11"
                              aria-label={roadmapCopy.rowMenu.open}
                            >
                              <MoreHorizontal size={16} aria-hidden />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setLocation(`/roadmap/${r.id}?rename=1`)}>
                              {roadmapCopy.rowMenu.rename}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={duplicate.isPending}
                              onSelect={() =>
                                duplicate.mutate(r.id, {
                                  onSuccess: (saved) => setLocation(`/roadmap/${saved.id}`),
                                  onError: () => toast.error(copy.failed),
                                })
                              }
                            >
                              {roadmapCopy.rowMenu.duplicate}
                            </DropdownMenuItem>
                            {!r.isBuiltIn && (
                              <DropdownMenuItem onSelect={() => setDeleting(r)}>
                                {roadmapCopy.rowMenu.delete}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {q.hasNextPage && (
              <div className="p-4">
                <button
                  type="button"
                  className="btn btn-line"
                  disabled={q.isFetchingNextPage}
                  onClick={() => q.fetchNextPage().then((r) => r.isError && toast.error(copy.error))}
                >
                  {copy.showMore}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <RoadmapTemplatePicker open={picking} onOpenChange={setPicking} />

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            h1.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting ? roadmapCopy.deleteConfirm.title(deleting.name) : ""}</AlertDialogTitle>
            <AlertDialogDescription>{roadmapCopy.deleteConfirm.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{roadmapCopy.deleteConfirm.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting)
                  remove.mutate(deleting.id, {
                    onSuccess: () => toast.success(copy.deleted),
                    onError: () => toast.error(copy.failed),
                  });
                setDeleting(null);
              }}
            >
              {roadmapCopy.deleteConfirm.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
