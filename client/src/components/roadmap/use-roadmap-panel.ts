import { useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import type { CreatePrefill } from "@/components/roadmap/row-actions";

/** The roadmap's one right side panel (Global Constraints): Configure, an initiative, or a new one. */
export type PanelState =
  | { kind: "configure" }
  | { kind: "view"; initiativeId: string }
  | { kind: "create"; prefill: CreatePrefill; rowTitle: string; nonce?: number }
  | null;

/** What opened the panel, for focus on close (DS15) and the create row's outline (DS9). */
export type PanelOpener = { initiativeId?: string; rowKey?: string };

const attr = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`;

/** DS15: the bar or card that opened the panel if it is still in the DOM, else its row's "+", else the h1. */
export function focusAfterClose({ initiativeId, rowKey }: PanelOpener) {
  const q = (selector: string) => document.querySelector<HTMLElement>(selector);
  const opener = initiativeId
    ? (q(attr("data-testid", `roadmap-bar-${initiativeId}`)) ?? q(attr("data-open-initiative", initiativeId)))
    : null;
  (opener ?? (rowKey ? q(attr("data-add-to-row", rowKey)) : null) ?? q("h1"))?.focus();
}

/**
 * Panel state for Roadmap.tsx. `?initiative=<id>` follows the view panel with a
 * history replace, and `?rename=1` drops once the name has opened, in one URL
 * write so neither undoes the other. A switch the page drives while the create
 * form has typed values waits for the discard question (P8).
 */
export function useRoadmapPanel({ dropRename }: { dropRename: boolean }) {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const [state, setState] = useState<{ panel: PanelState; from: PanelOpener }>(() => {
    const id = new URLSearchParams(search).get("initiative");
    return { panel: id ? { kind: "view", initiativeId: id } : null, from: id ? { initiativeId: id } : {} };
  });
  const { panel, from } = state;

  const viewId = panel?.kind === "view" ? panel.initiativeId : null;
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (dropRename) params.delete("rename");
    if (viewId) params.set("initiative", viewId);
    else params.delete("initiative");
    const next = params.toString();
    if (next !== search) setLocation(next ? `${location}?${next}` : location, { replace: true });
  }, [search, dropRename, viewId, location, setLocation]);

  // Refs: the bar's deferred open and the create form's dirty flag arrive outside render (pitfall 20).
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const dirty = useRef(false);
  const [asking, setAsking] = useState<{ panel: PanelState; from: PanelOpener } | null>(null);
  const returnFocus = useRef(false);
  const nonce = useRef(0);

  /**
   * Shows `next` at once, no question (after Create, or once Discard was chosen). Each create
   * gets a new nonce, so Discard on the same row's "+" remounts a clean form (F1).
   */
  const replace = (next: PanelState, opener: PanelOpener = {}) =>
    setState({ panel: next?.kind === "create" ? { ...next, nonce: ++nonce.current } : next, from: opener });
  /** A switch the page drives: asks first while the create form has typed values. */
  const open = (next: PanelState, opener: PanelOpener = {}) => {
    if (panelRef.current?.kind === "create" && dirty.current) setAsking({ panel: next, from: opener });
    else replace(next, opener);
  };
  /** The panel's own close (it already asked or flushed); focus goes back per DS15. */
  const close = () => {
    returnFocus.current = true;
    setState((s) => ({ panel: null, from: s.from }));
  };
  useEffect(() => {
    if (panel !== null || !returnFocus.current) return;
    returnFocus.current = false;
    focusAfterClose(from);
  }, [panel, from]);

  return {
    panel,
    /** The row the create form adds to, for its header outline. */
    createRowKey: panel?.kind === "create" ? (from.rowKey ?? null) : null,
    open,
    replace,
    close,
    setDirty: (d: boolean) => {
      dirty.current = d;
    },
    discardQuestion: {
      open: asking !== null,
      keepEditing: () => setAsking(null),
      discard: () => {
        if (!asking) return;
        dirty.current = false;
        setAsking(null);
        replace(asking.panel, asking.from);
      },
    },
  };
}
