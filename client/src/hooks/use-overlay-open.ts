import { useEffect, useState } from "react";

/**
 * Tracks whether a full-screen overlay (the mobile drawer, a shadcn Sheet)
 * is open, via the `document.body.dataset.overlayOpen` flag those surfaces
 * set. Lets PaceFAB hide itself without a prop chain from every overlay
 * down to the FAB - they only share a body attribute.
 */
export function useOverlayOpen(): boolean {
  const [open, setOpen] = useState(() => document.body.dataset.overlayOpen === "1");

  useEffect(() => {
    const read = () => setOpen(document.body.dataset.overlayOpen === "1");
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-overlay-open"] });
    return () => observer.disconnect();
  }, []);

  return open;
}
