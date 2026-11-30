import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from "react";
import { X } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { roadmapCopy } from "@/lib/copy/roadmap";

const DOCKED = "(min-width: 1200px)";
const subscribe = (cb: () => void) => {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(DOCKED);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
};
const docked = () => typeof window.matchMedia !== "function" || window.matchMedia(DOCKED).matches;

/** Help text in a side panel: 16px --ink-2, never .caption (DS10). */
export const PANEL_TEXT = "text-(length:--step-0) text-(--ink-2)";

export type RoadmapSidePanelProps = {
  open: boolean;
  heading: ReactNode;
  headerActions?: ReactNode;
  intro?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
};

/**
 * The roadmap's right side panel shell, shared by Configure and the initiative
 * panel (DS14, DS15): a 340px aside at 1200px and wider, a right Sheet below.
 * Docked, the heading takes focus on open and Escape closes unless a popover
 * or select already handled it.
 */
export function RoadmapSidePanel({ open, heading, headerActions, intro, footer, onClose, children }: RoadmapSidePanelProps) {
  const isDocked = useSyncExternalStore(subscribe, docked);
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // preventScroll: the page stays where it was, with the clicked bar on screen (F2).
    if (open && isDocked) headingRef.current?.focus({ preventScroll: true });
  }, [open, isDocked]);

  const close = (
    <button type="button" className="btn btn-line btn-sm shrink-0" aria-label={roadmapCopy.panel.close} onClick={onClose}>
      <X size={14} aria-hidden />
    </button>
  );
  // The Sheet brings its own named Close button (top right), so only the aside adds one.
  const head = (title: ReactNode, withClose: boolean) => (
    <div className={withClose ? "flex items-start gap-2" : "pr-8"}>
      <div className="min-w-0 flex-1">{title}</div>
      {withClose && close}
    </div>
  );
  const actions = headerActions && <div className="mt-2 flex flex-wrap items-center gap-2">{headerActions}</div>;
  const body = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer && <div className="shrink-0 pt-3">{footer}</div>}
    </>
  );

  if (!isDocked) {
    return (
      <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          side="right"
          className="flex flex-col"
          {...(intro ? {} : { "aria-describedby": undefined })}
        >
          {head(<SheetTitle asChild><h2 className="break-words">{heading}</h2></SheetTitle>, false)}
          {actions}
          {intro && <SheetDescription asChild><div className={`mt-1 ${PANEL_TEXT}`}>{intro}</div></SheetDescription>}
          {body}
        </SheetContent>
      </Sheet>
    );
  }
  if (!open) return null;
  return (
    <aside
      aria-labelledby={headingId}
      // Sticks below the app's 56px sticky topbar (editorial.css .topbar) as the page scrolls. The
      // height also leaves the page's 32px bottom padding, or at the very bottom sticky pushes it under the topbar.
      className="card sticky top-14 flex max-h-[calc(100dvh-5.5rem)] shrink-0 flex-col self-start p-4"
      style={{ width: 340 }}
      onKeyDown={(e) => {
        // An open popover or select takes Esc first (Radix marks it handled).
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
    >
      {head(<h2 id={headingId} ref={headingRef} tabIndex={-1} className="break-words">{heading}</h2>, true)}
      {actions}
      {intro && <div className={`mt-1 ${PANEL_TEXT}`}>{intro}</div>}
      {body}
    </aside>
  );
}
