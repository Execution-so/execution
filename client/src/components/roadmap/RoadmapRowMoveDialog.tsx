import { useEffect, useRef } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { roadmapCopy } from "@/lib/copy/roadmap";

const copy = roadmapCopy.rowMove;

export type RowMoveChange = { label: string; from: string; to: string };

/**
 * The confirm before a row move (DS18). With `rows` ("Move to row…"), it first
 * lists the rows to pick from; the page then passes the picked row's changes.
 */
export function RoadmapRowMoveDialog({
  open,
  title,
  changes,
  rows,
  onPickRow,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  changes: RowMoveChange[];
  rows?: { key: string; title: string }[];
  onPickRow?: (key: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const moveRef = useRef<HTMLButtonElement>(null);
  const picking = !!rows;
  // From the row list to the confirm the dialog stays open: Move takes focus there too.
  useEffect(() => {
    if (open && !picking) moveRef.current?.focus();
  }, [open, picking]);

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialogContent
        // The row list has no description; the confirm's is the Undo hint.
        {...(picking ? { "aria-describedby": undefined } : {})}
        onOpenAutoFocus={(e) => {
          if (picking) return;
          e.preventDefault();
          moveRef.current?.focus();
        }}
      >
        <AlertDialogTitle className="break-words">{copy.confirmTitle(title)}</AlertDialogTitle>
        {picking ? (
          <>
            <p className="label">{copy.pickRow}</p>
            <ul className="flex flex-col gap-1">
              {rows.map((r) => (
                <li key={r.key}>
                  <button
                    type="button"
                    className="btn btn-line btn-sm w-full justify-start text-left pointer-coarse:min-h-11"
                    onClick={() => onPickRow?.(r.key)}
                  >
                    {r.title}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {changes.map((c) => (
                <li
                  key={c.label}
                  aria-label={c.label === copy.fields.dates ? copy.datesChange(c.from, c.to) : copy.change(c.label, c.from, c.to)}
                  className="flex flex-col gap-1"
                >
                  <span className="label">{c.label}</span>
                  <span style={{ color: "var(--ink-3)" }}>{c.from}</span>
                  <span style={{ color: "var(--ink-1)" }}>{c.to}</span>
                </li>
              ))}
            </ul>
            <AlertDialogDescription style={{ color: "var(--ink-2)" }}>{copy.undoHint}</AlertDialogDescription>
          </>
        )}
        <AlertDialogFooter className="gap-2">
          <button type="button" className="btn btn-line" onClick={onCancel}>
            {copy.cancel}
          </button>
          {!picking && (
            <button ref={moveRef} type="button" className="btn btn-ink" onClick={onConfirm}>
              {copy.confirm}
            </button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
